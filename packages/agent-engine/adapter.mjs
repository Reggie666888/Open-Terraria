// The same contract can be implemented by a mod, a simulation or a game's public API.
import { decide, learnTransition, planFromExperience, readFacts, readInterface, readSituation } from './engine.mjs';
import { satisfies, SkillMemory, validTerm } from './memory.mjs';
import { RoutineBook } from './routines.mjs';

const sameTarget = (a, b) => a?.key === b.key && a.op === b.op && a.value === b.value;

function procedureFor(book, spec, goal, target, teach, signal) {
  const known = book.recall(goal);
  let trial = known && sameTarget(known.check, target) ? book.start(goal, known) : undefined;
  let index = 0, attempts = 0, source = 'routine', feedback, certifiable = true;
  const completed = [];

  function reject(reason, before, after) {
    feedback = {reason, index, action: trial?.steps[index], before, after};
    if (trial) book.finish(trial, false);
    trial = undefined;
    index = 0;
  }
  return {
    async next(situation, memory) {
      if (trial && !situation.allowed.includes(trial.steps[index])) reject('step-unavailable');
      if (!trial && !feedback && teach && attempts === 0) {
        const path = planFromExperience(memory, spec.actions, situation.facts, situation.allowed, target);
        if (path) return {action: path[0], source: 'experience'};
      }
      while (!trial && teach && attempts < 2) {
        attempts++;
        signal?.throwIfAborted();
        const request = structuredClone({game: spec.game, version: spec.version, rules: spec.rules, goal, target,
          facts: situation.facts, actions: spec.actions, available: situation.allowed, completed, feedback});
        let lesson;
        try { lesson = await teach(request, signal); }
        catch { signal?.throwIfAborted(); attempts = 2; break; }
        signal?.throwIfAborted();
        if (!lesson) { attempts = 2; break; }
        // The host supplied the success condition. The teacher cannot replace it with an easier one.
        if (lesson.check !== undefined && !sameTarget(lesson.check, target)) { reject('different-target'); continue; }
        // A repair describes the remaining work. Keep the causal prefix that already ran in this world.
        if (Array.isArray(lesson.steps) && lesson.steps.length > 0 && lesson.steps.length <= 12) {
          trial = book.start(goal, {steps: [...completed, ...lesson.steps], check: target});
        }
        if (!trial) { reject('invalid-procedure'); continue; }
        index = completed.length;
        for (let i = 0; i < index; i++) trial.record(i, true);
        if (!situation.allowed.includes(trial.steps[index])) { reject('step-unavailable'); continue; }
        source = 'teaching';
      }
      if (trial) return {action: trial.steps[index], source};
    },
    receipt(action, success, advanced, met, before, after) {
      if (advanced) completed.push(action.id);
      if (!success && (action.observes ?? Object.keys(after)).some(key => before[key] !== after[key])) certifiable = false;
      if (!trial) {
        // A formerly reliable low-level transition can stop working on this particular site.
        if (!advanced && teach && attempts < 2)
          feedback = {reason:'no-verified-effect', index:completed.length, action:action.id, before, after};
        return false;
      }
      if (!trial.record(index, success === true && advanced)) { reject('no-verified-effect', before, after); return false; }
      index++;
      if (!met && index === trial.steps.length) { reject('target-unmet', before, after); return false; }
      if (!met) return false;
      // Meeting the target early cannot certify the untried tail.
      return book.finish(trial, certifiable);
    },
  };
}

export async function connectGame(adapter, {storage, propose, teach} = {}) {
  const spec = readInterface(await adapter.describe());
  const bytes = new TextEncoder().encode(JSON.stringify(spec));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const namespace = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  const memory = new SkillMemory(storage, {key: 'agent.skills.' + namespace});
  const actions = new Map(spec.actions.map(action => [action.id, action]));
  const routineKey = 'agent.routines.' + namespace;
  let saved;
  try { saved = JSON.parse(storage?.getItem(routineKey) ?? 'null'); } catch { /* corrupt or unavailable storage */ }
  const book = new RoutineBook({scope: namespace,
    readStep: step => actions.has(step) ? step : undefined,
    readCheck: check => validTerm(check, true) ? {key: check.key, op: check.op, value: check.value} : undefined,
  }, saved);
  let busy = false;
  return {
    spec,
    memory,
    async run(goal, target, {limit = 32, signal} = {}) {
      if (!validTerm(target, true)) throw Error('A measurable target is required');
      if (!Number.isInteger(limit) || limit < 1 || limit > 4096) throw Error('Invalid step limit');
      if (busy) throw Error('Adapter is already running a goal');
      busy = true;
      const steps = [];
      try {
        const procedure = procedureFor(book, spec, goal, target, teach, signal);
        for (let attempt = 0; attempt < limit; attempt++) {
          signal?.throwIfAborted();
          const facts = readFacts(await adapter.observe());
          const available = await adapter.available(facts);
          const situation = readSituation(spec, {goal, facts, actions: available, target});
          if (satisfies(target, facts)) return {status: 'complete', steps};
          if (!situation.allowed.length) return {status: 'blocked', steps};
          const next = await procedure.next(situation, memory) ?? await decide(spec, memory, situation, propose);
          signal?.throwIfAborted();
          const before = readFacts(await adapter.observe());
          if (satisfies(target, before)) return {status: 'complete', steps};
          const action = actions.get(next.action);
          const relevant = action.context ?? new Set([...Object.keys(facts), ...Object.keys(before)]);
          if ([...relevant].some(key => before[key] !== facts[key]) ||
              !action.when.every(term => satisfies(term, before)) ||
              !(await adapter.available(before)).includes(next.action)) continue;
          signal?.throwIfAborted();
          const success = await adapter.execute(next.action, signal);
          const after = readFacts(await adapter.observe());
          const advanced = learnTransition(memory, actions.get(next.action), before, after, success);
          steps.push({action: next.action, source: next.source, success, advanced});
          const met = satisfies(target, after);
          signal?.throwIfAborted();
          if (procedure.receipt(action, success, advanced, met, before, after)) {
            try { storage?.setItem(routineKey, JSON.stringify(book.snapshot())); } catch { /* keep in memory */ }
          }
          if (met) return {status: 'complete', steps};
        }
        return {status: 'limit', steps};
      } finally { busy = false; memory.flush(); }
    },
  };
}
