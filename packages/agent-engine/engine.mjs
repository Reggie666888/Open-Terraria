// Runs in both a browser mod and Node. Actions only become real when the host executes them.
import { satisfies, validFact, validTerm } from './memory.mjs';

export class ContractError extends Error {}
function requireValue(condition, message) {
  if (!condition) throw new ContractError(message);
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const short = (value, max) => typeof value === 'string' && !!value.trim() && value.length <= max;
const keyName = key => short(key, 128) && !['__proto__', 'prototype', 'constructor'].includes(key) && !key.startsWith('@engine:');

function distinctKeys(values, max) {
  requireValue(Array.isArray(values) && values.length <= max && values.every(keyName) &&
    new Set(values).size === values.length, 'Invalid observation keys');
  return [...values];
}

export function readInterface(input) {
  requireValue(object(input) && [input.game, input.version].every(s => short(s, 80)) &&
    (input.rules === undefined || typeof input.rules === 'string' && input.rules.length <= 12000),
    'A game ID, interface version and optional rules text are required');
  requireValue(Array.isArray(input.actions) && input.actions.length > 0 && input.actions.length <= 128,
    'Register between 1 and 128 actions');
  const actions = input.actions.map(a => {
    requireValue(object(a) && keyName(a.id) && short(a.description, 800), 'Invalid action definition');
    const when = a.when ?? [];
    requireValue(Array.isArray(when) && when.length <= 8 && when.every(t => validTerm(t, true) && keyName(t.key)),
      'Invalid action conditions');
    return {id: a.id, description: a.description, when: when.map(({key, op, value}) => ({key, op, value})),
      ...(a.context === undefined ? {} : {context: distinctKeys(a.context, 32)}),
      ...(a.observes === undefined ? {} : {observes: distinctKeys(a.observes, 40)})};
  });
  requireValue(new Set(actions.map(a => a.id)).size === actions.length, 'Duplicate action ID');
  let intents;
  if (input.intents !== undefined) {
    requireValue(Array.isArray(input.intents) && input.intents.length <= 48, 'Invalid player commands');
    intents = input.intents.map(intent => {
      const fields = intent?.fields ?? {};
      requireValue(keyName(intent?.id) && short(intent.description, 800) && object(fields) &&
        Object.keys(fields).length <= 12 && Object.entries(fields).every(([key, type]) =>
          keyName(key) && ['text', 'integer', 'boolean'].includes(type)), 'Invalid command definition');
      return {id: intent.id, description: intent.description, fields: {...fields}};
    });
    requireValue(new Set(intents.map(i => i.id)).size === intents.length, 'Duplicate command');
  }
  return {game: input.game, version: input.version, rules: input.rules ?? '', actions, ...(intents ? {intents} : {})};
}

export function readFacts(input) {
  requireValue(object(input) && Object.keys(input).length <= 40, 'Expected at most 40 named facts');
  for (const [key, value] of Object.entries(input)) {
    requireValue(keyName(key) && validFact(value) && (typeof value !== 'string' || value.length <= 512), 'Invalid observed fact');
  }
  return {...input};
}

export function readSituation(spec, input) {
  requireValue(object(input) && short(input.goal, 2000), 'Describe the current goal');
  requireValue(Array.isArray(input.actions) && input.actions.length <= spec.actions.length &&
    new Set(input.actions).size === input.actions.length, 'Provide the available action IDs');
  const facts = readFacts(input.facts);
  const known = new Map(spec.actions.map(a => [a.id, a]));
  requireValue(input.actions.every(id => known.has(id)), 'Unknown action');
  const allowed = input.actions.filter(id => known.get(id).when.every(t => satisfies(t, facts)));
  const target = input.target;
  requireValue(target === undefined || validTerm(target, true) && keyName(target.key), 'Invalid goal condition');
  return {goal: input.goal, facts, allowed, target};
}

function applyEffects(before, effects) {
  const after = {...before};
  for (const {key, op, value} of effects) {
    if (op === 'set') after[key] = value;
    else if (Number.isFinite(after[key]) && Number.isFinite(after[key] + value)) after[key] += value;
    else return;
  }
  return after;
}

const signature = facts => JSON.stringify(Object.keys(facts).sort().map(k => [k, facts[k]]));

// Breadth-first over verified transitions. Only the first action is authorized by a live
// observation; after it runs the host samples again before the next decision.
export function planFromExperience(memory, actions, facts, allowed, target) {
  if (!target || satisfies(target, facts)) return;
  const visited = new Set([signature(facts)]);
  const queue = [{facts, path: []}];
  const first = new Set(allowed);
  // A stable order resolves equal-length plans in favour of more reliable methods.
  for (let head = 0; head < queue.length && head < 256; head++) {
    const state = queue[head];
    const options = (head === 0 ? actions.filter(a => first.has(a.id)) : actions)
      .filter(a => a.when.every(t => satisfies(t, state.facts)) && memory.rank(a.id, state.facts) > 0)
      .sort((a, b) => memory.rank(b.id, state.facts) - memory.rank(a.id, state.facts));
    for (const action of options) {
      for (const outcome of memory.outcomes(action.id, state.facts)) {
        const next = applyEffects(state.facts, outcome.effects);
        if (!next) continue;
        const path = [...state.path, action.id];
        if (satisfies(target, next)) return path;
        const key = signature(next);
        if (path.length < 6 && visited.size < 256 && !visited.has(key)) {
          visited.add(key);
          queue.push({facts: next, path});
        }
      }
    }
  }
}

function contextFor(action, before) {
  // When keys are unspecified, conservatively retain the observed conditions. An adapter
  // may declare a smaller set of relevant inputs to generalize across irrelevant facts.
  const keys = action.context ?? Object.keys(before);
  return [...action.when, ...keys.filter(key => Object.hasOwn(before, key))
    .map(key => ({key, op: 'eq', value: before[key]}))];
}

export function learnTransition(memory, action, before, after, success) {
  requireValue(typeof success === 'boolean', 'Report an observed action outcome');
  const effects = [];
  for (const key of action.observes ?? Object.keys(after)) {
    if (!Object.hasOwn(after, key) || after[key] === before[key]) continue;
    if (Number.isFinite(before[key]) && Number.isFinite(after[key]) && Number.isFinite(after[key] - before[key])) {
      effects.push({key, op: 'delta', value: after[key] - before[key]});
    } else effects.push({key, op: 'set', value: after[key]});
  }
  const advanced = success && effects.length > 0;
  if (!advanced) {
    // A completed animation, unchanged state or failed command cannot teach a productive transition.
    memory.record(action.id, contextFor(action, before), [{key: '@engine:progress', op: 'set', value: false}], false);
  } else memory.record(action.id, contextFor(action, before), effects, true);
  return advanced;
}

export async function decide(spec, memory, situation, propose) {
  const {facts, allowed, target, goal} = situation;
  if (target && satisfies(target, facts)) return {action: null, source: 'complete', path: []};
  if (!allowed.length) return {action: null, source: 'blocked', path: []};
  const path = planFromExperience(memory, spec.actions, facts, allowed, target);
  if (path) return {action: path[0], source: 'experience', path};
  const trials = allowed.map(id => ({id, ...memory.stats(id, facts)}));
  // Prefer a fresh alternative over repeating a method whose observed attempts mostly failed.
  const viable = trials.filter(t => !t.fail || t.ok > t.fail);
  const candidates = viable.length ? viable : trials;
  if (propose) {
    const ids = new Set(candidates.map(t => t.id));
    const choice = await propose({game: spec.game, rules: spec.rules, goal, target, facts,
      options: spec.actions.filter(a => ids.has(a.id)), trials});
    if (ids.has(choice)) return {action: choice, source: 'model'};
  }
  const [choice] = candidates.sort((a, b) => (a.ok + a.fail) - (b.ok + b.fail) || a.fail - b.fail);
  return {action: choice.id, source: 'explore'};
}
