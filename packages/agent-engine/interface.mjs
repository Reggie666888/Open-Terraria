// Bind a one-time JSON interface description to functions from a game's SDK.
// The host explicitly supplies the allowed API object; no source evaluation or global lookup.
import { readInterface, ContractError } from './engine.mjs';
import { validFact } from './memory.mjs';

export function bindInterface(api, manifest) {
  const spec = readInterface(manifest);
  const bind = name => {
    if (typeof name !== 'string' || ['constructor','__proto__','prototype'].includes(name) ||
        !Object.hasOwn(api, name)) throw new ContractError('Unknown game API function: ' + name);
    const fn = api[name];
    if (typeof fn !== 'function') throw new ContractError('Expected game API function: ' + name);
    return fn.bind(api);
  };
  if (!manifest.facts || Array.isArray(manifest.facts) || typeof manifest.facts !== 'object' ||
      Object.keys(manifest.facts).length > 40) throw new ContractError('Describe the observable game facts');
  const readers = Object.entries(manifest.facts).map(([key, name]) => [key, bind(name)]);
  const actions = new Map(manifest.actions.map(action => {
    const args = action.args ?? [];
    if (!Array.isArray(args) || args.length > 16 || !args.every(validFact)) throw new ContractError('Invalid game API arguments');
    return [action.id, {call:bind(action.call), args:[...args], available:action.available ? bind(action.available) : null}];
  }));
  return {
    describe: () => spec,
    async observe() {
      return Object.fromEntries(await Promise.all(readers.map(async ([key, read]) => [key, await read()])));
    },
    async available() {
      const ids = [];
      for (const [id, action] of actions)
        if (!action.available || await action.available(...action.args) === true) ids.push(id);
      return ids;
    },
    execute(id) {
      const action = actions.get(id);
      if (!action) throw new ContractError('Unregistered action: ' + id);
      return action.call(...action.args);
    },
  };
}
