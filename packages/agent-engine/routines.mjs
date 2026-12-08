// The model proposes a procedure. Only the game can acknowledge its execution.
const maxRoutines = 32;
const maxSteps = 12;

function phrase(value) {
  if (typeof value !== 'string' || value.length > 1000) return '';
  const normalized = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  return normalized.length <= 1000 ? normalized : '';
}

// Keep the save format JSON-only and bound work before running adapter validators.
// Object fields with undefined values are optional adapter fields, as in JSON.stringify.
function copyPlanData(input) {
  let nodes = 0, chars = 0;
  function copy(value, depth) {
    if (++nodes > 1200 || depth > 12) throw Error('Recipe data too large');
    if (typeof value === 'string') {
      chars += value.length;
      if (value.length > 2000 || chars > 16000) throw Error('Recipe text too large');
      return value;
    }
    if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return value;
    if (Array.isArray(value) && value.length <= 128) return Object.freeze(value.map(v => copy(v, depth + 1)));
    if (!value || typeof value !== 'object' ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error('Expected plain recipe data');
    const keys = Object.keys(value);
    if (keys.length > 64) throw Error('Too many recipe fields');
    const result = {};
    for (const key of keys) {
      if (key.length > 128 || ['__proto__', 'prototype', 'constructor'].includes(key)) throw Error('Invalid recipe field');
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!Object.hasOwn(field, 'value')) throw Error('Expected plain recipe data');
      if (field.value !== undefined) result[key] = copy(field.value, depth + 1);
    }
    return Object.freeze(result);
  }
  return copy(input, 0);
}

export class RoutineBook {
  #scope;
  #readStep;
  #readCheck;
  #entries = new Map();
  #pending = new WeakMap();
  #serial = 0;

  constructor({scope, readStep, readCheck}, saved) {
    if (!phrase(scope) || typeof readStep !== 'function' || typeof readCheck !== 'function')
      throw Error('Supply an adapter scope and validators for steps and completion checks');
    this.#scope = scope;
    this.#readStep = readStep;
    this.#readCheck = readCheck;
    if (saved?.version !== 1 || saved.scope !== scope || !Array.isArray(saved.routines)) return;
    for (const row of saved.routines.slice(-maxRoutines)) {
      const goal = phrase(row?.goal);
      const plan = this.#readPlan(goal, row);
      if (plan) this.#store(goal, plan, phrase(row.alias), 0);
    }
  }

  #readPlan(goal, raw) {
    if (!goal || !Array.isArray(raw?.steps) || !raw.steps.length || raw.steps.length > maxSteps ||
        !Object.hasOwn(raw, 'check') || raw.check == null) return;
    try {
      const input = copyPlanData({steps: raw.steps, check: raw.check});
      const steps = Array.from(input.steps, step => this.#readStep(step));
      if (steps.some(step => step == null)) return;
      const check = this.#readCheck(input.check, steps, goal);
      if (check == null) return;
      return copyPlanData({steps, check});
    } catch { return; }
  }

  #store(goal, plan, alias, serial) {
    this.#entries.delete(goal);
    this.#entries.set(goal, {goal, plan, alias, serial});
    if (this.#entries.size > maxRoutines) this.#entries.delete(this.#entries.keys().next().value);
  }

  start(expression, proposal) {
    const goal = phrase(expression), plan = this.#readPlan(goal, proposal);
    if (!plan) return;
    const progress = {goal, plan, count: 0, failed: false, serial: ++this.#serial};
    const trial = Object.freeze({...plan, record: (index, success) => {
      if (!this.#pending.has(trial) || progress.failed || !Number.isInteger(index) ||
          index < 0 || index >= plan.steps.length || index > progress.count) return false;
      if (success !== true) { progress.failed = true; return false; }
      if (index === progress.count) progress.count++;
      return true;
    }});
    this.#pending.set(trial, progress);
    return trial;
  }

  finish(trial, verified, playerAlias) {
    const run = this.#pending.get(trial);
    if (!run) return false;
    this.#pending.delete(trial);
    if (verified !== true || run.failed || run.count !== run.plan.steps.length ||
        (this.#entries.get(run.goal)?.serial ?? 0) > run.serial) return false;
    const existing = this.#entries.get(run.goal);
    this.#store(run.goal, run.plan, phrase(playerAlias) || existing?.alias || '', run.serial);
    return true;
  }

  recall(expression) {
    const key = phrase(expression);
    if (!key) return;
    let entry = this.#entries.get(key);
    if (!entry) {
      // Never choose between two different procedures given the same nickname.
      const matches = [...this.#entries.values()].filter(row => row.alias === key);
      if (matches.length === 1) entry = matches[0];
    }
    if (entry) return this.#readPlan(entry.goal, entry.plan);
  }

  snapshot() {
    return {version: 1, scope: this.#scope, routines: [...this.#entries.values()].map(({goal, alias, plan}) =>
      ({goal, ...(alias ? {alias} : {}), steps: plan.steps, check: plan.check}))};
  }
}
