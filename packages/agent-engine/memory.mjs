// One vocabulary for observed predicates and effects. Games supply their own keys and storage.
const maxRules = 384;
export const validFact = value => typeof value === 'boolean' || typeof value === 'string' ||
  (typeof value === 'number' && Number.isFinite(value));

export function validTerm(term, guard) {
  if (typeof term?.key !== 'string' || !term.key.length || term.key.length > 128) return false;
  if (term.op === (guard ? 'eq' : 'set')) return validFact(term.value);
  return (guard ? ['gte', 'lte'] : ['delta']).includes(term.op) && Number.isFinite(term.value);
}

export function satisfies(term, facts) {
  if (!Object.hasOwn(facts, term.key)) return false;
  const value = facts[term.key];
  if (term.op === 'eq') return value === term.value;
  return typeof value === 'number' && (term.op === 'gte' ? value >= term.value : value <= term.value);
}

const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const score = (ok, fail) => (ok - fail) / (2 + ok + fail);
const productive = t => t.op === 'delta' ? t.value > 0 : t.value !== false && t.value !== 0 && t.value !== '';

export class SkillMemory {
  #terms = [];
  #ids = new Map();
  #actions = new Map();
  #outputs = new Map();
  #count = 0;
  #timer;
  #storage;
  #key;

  constructor(storage, {key = 'agent.skills.v1', legacyKey, migrateEffect} = {}) {
    this.#storage = storage;
    this.#key = key;
    if (!storage) return;
    let current, data;
    try {
      current = storage.getItem(key);
      const raw = current ?? (legacyKey && storage.getItem(legacyKey));
      if (!raw) return;
      data = JSON.parse(raw);
    } catch { return; }
    if (!Array.isArray(data?.atoms) || data.atoms.length > maxRules * 96 || !Array.isArray(data.rules)) return;
    const resolve = index => Number.isSafeInteger(index) && index >= 0 ? data.atoms[index] : undefined;
    for (const rule of data.rules.slice(-maxRules)) {
      if (typeof rule?.action !== 'string' || !Array.isArray(rule.guards) || rule.guards.length > 48 ||
          ![rule.ok, rule.fail].every(n => Number.isSafeInteger(n) && n >= 0)) continue;
      const guards = rule.guards.map(resolve);
      const effects = current == null && migrateEffect && typeof rule.effect === 'string'
        ? migrateEffect(rule.effect)
        : Array.isArray(rule.effects) && rule.effects.length <= 48 ? rule.effects.map(resolve) : [];
      if (guards.every(t => validTerm(t, true)) && effects.length && effects.every(t => validTerm(t, false))) {
        this.#insert({...rule, guards: this.#internAll(guards), effects: this.#internAll(effects)});
      }
    }
  }

  #internAll(terms) {
    const ids = terms.map(({key, op, value}) => {
      const signature = JSON.stringify([key, op, value]);
      let id = this.#ids.get(signature);
      if (id === undefined) {
        id = this.#terms.length;
        this.#ids.set(signature, id);
        this.#terms.push({key, op, value});
      }
      return id;
    });
    return [...new Set(ids)].sort((a, b) => a - b);
  }

  #outputKeys(rule) {
    return new Set(rule.effects.map(i => this.#terms[i]).filter(productive).map(t => t.key));
  }

  #insert(rule) {
    const bucket = this.#actions.get(rule.action) ?? [];
    bucket.push(rule);
    this.#actions.set(rule.action, bucket);
    for (const key of this.#outputKeys(rule)) {
      const index = this.#outputs.get(key) ?? new Set();
      index.add(rule);
      this.#outputs.set(key, index);
    }
    this.#count++;
  }

  #evict() {
    const [action, bucket] = this.#actions.entries().next().value;
    const rule = bucket.shift();
    if (!bucket.length) this.#actions.delete(action);
    for (const key of this.#outputKeys(rule)) {
      const index = this.#outputs.get(key);
      index.delete(rule);
      if (!index.size) this.#outputs.delete(key);
    }
    this.#count--;
  }

  record(action, guards, effects, success) {
    if (!action || !Array.isArray(guards) || !Array.isArray(effects) || guards.length > 48 ||
        !guards.every(t => validTerm(t, true)) || !effects.length || effects.length > 48 ||
        !effects.every(t => validTerm(t, false))) return;
    const pre = this.#internAll(guards), post = this.#internAll(effects);
    let rule = this.#actions.get(action)?.find(r => same(pre, r.guards) && same(post, r.effects));
    if (!rule) {
      if (this.#count >= maxRules) this.#evict();
      rule = {action, guards: pre, effects: post, ok: 0, fail: 0};
      this.#insert(rule);
    }
    if (rule.ok + rule.fail >= 64) {
      rule.ok = Math.floor(rule.ok / 2);
      rule.fail = Math.floor(rule.fail / 2);
    }
    if (success) rule.ok++;
    else rule.fail++;
    if (this.#storage && !this.#timer) this.#timer = setTimeout(() => this.flush(), 500);
    if (!this.#storage && this.#terms.length > maxRules * 96) this.flush();
  }

  #matches(rule, facts) {
    return rule.guards.every(i => satisfies(this.#terms[i], facts));
  }

  stats(action, facts) {
    let ok = 0, fail = 0;
    for (const rule of this.#actions.get(action) ?? []) {
      if (this.#matches(rule, facts)) { ok += rule.ok; fail += rule.fail; }
    }
    return {ok, fail};
  }

  rank(action, facts) {
    const {ok, fail} = this.stats(action, facts);
    return score(ok, fail);
  }

  #view(rule, ready, confidence) {
    return {action: rule.action, guards: rule.guards.map(i => ({...this.#terms[i]})),
      effects: rule.effects.map(i => ({...this.#terms[i]})), ready, score: confidence};
  }

  // Planning includes measured effects such as turning a switch off or spending a resource.
  outcomes(action, facts) {
    return (this.#actions.get(action) ?? []).filter(r => r.ok > r.fail && this.#matches(r, facts))
      .map(r => this.#view(r, true, score(r.ok, r.fail))).sort((a, b) => b.score - a.score);
  }

  producers(output, facts) {
    const hits = [], scores = new Map();
    for (const rule of this.#outputs.get(output) ?? []) {
      if (!rule.ok || (facts && !this.#matches(rule, facts))) continue;
      if (facts && !scores.has(rule.action)) scores.set(rule.action, this.rank(rule.action, facts));
      hits.push(this.#view(rule, facts ? true : undefined, scores.get(rule.action) ?? score(rule.ok, rule.fail)));
    }
    return hits.sort((a, b) => b.score - a.score);
  }

  snapshot() {
    const old = this.#terms, rules = [...this.#actions.values()].flat();
    this.#terms = [];
    this.#ids.clear();
    for (const rule of rules) {
      rule.guards = this.#internAll(rule.guards.map(i => old[i]));
      rule.effects = this.#internAll(rule.effects.map(i => old[i]));
    }
    return JSON.stringify({atoms: this.#terms, rules});
  }

  flush() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const data = this.snapshot();
    try { this.#storage?.setItem(this.#key, data); } catch { /* Storage can be disabled or full. */ }
  }

  get size() { return this.#count; }
}
