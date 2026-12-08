import type {Atom, Facts, MemoryStore, SkillMemory} from './memory.mjs';
import type {GameInterface} from './engine.mjs';
type MaybePromise<T> = T | Promise<T>;
export interface GameHost {
  describe(): MaybePromise<unknown>;
  observe(): MaybePromise<Facts>;
  available(facts: Facts): MaybePromise<string[]>;
  execute(action: string, signal?: AbortSignal): MaybePromise<boolean>;
}
export interface RunResult {
  status: 'complete' | 'blocked' | 'limit';
  steps: {action: string; source: string; success: boolean; advanced: boolean}[];
}
export interface TeachingRequest {
  game: string; version: string; rules: string; goal: string; target: Atom; facts: Facts;
  actions: GameInterface['actions']; available: string[]; completed: string[];
  feedback?: {reason: string; index: number; action?: string; before?: Facts; after?: Facts};
}
export function connectGame(host: GameHost, options?: {
  storage?: MemoryStore;
  propose?: (input: unknown) => MaybePromise<string | undefined>;
  teach?: (input: TeachingRequest, signal?: AbortSignal) => MaybePromise<unknown>;
}): Promise<{
  spec: GameInterface; memory: SkillMemory;
  run(goal: string, target: Atom, options?: {limit?: number; signal?: AbortSignal}): Promise<RunResult>;
}>;
