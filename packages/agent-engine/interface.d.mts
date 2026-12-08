import type {GameHost} from './adapter.mjs';
import type {Atom, Fact} from './memory.mjs';
export interface InterfaceManifest {
  game: string; version: string; rules?: string;
  facts: Record<string,string>;
  actions: {id: string; description: string; call: string; available?: string; args?: Fact[]; when?: Atom[]; context?: string[]; observes?: string[]}[];
}
export function bindInterface(api: object, manifest: InterfaceManifest): GameHost;
