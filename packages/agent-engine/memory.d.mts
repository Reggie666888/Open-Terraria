export type Fact = string | number | boolean;
export type Facts = Readonly<Record<string, Fact>>;
export interface Atom { key: string; op: 'eq' | 'gte' | 'lte'; value: Fact }
export type Effect = {key: string; op: 'delta'; value: number} | {key: string; op: 'set'; value: Fact};
export interface Producer { action: string; guards: Atom[]; effects: Effect[]; score: number; ready: boolean | undefined }
export interface MemoryStore { getItem(key: string): string | null; setItem(key: string, value: string): void }
export function satisfies(term: Atom, facts: Facts): boolean;
export function validFact(value: unknown): boolean;
export function validTerm(value: unknown, guard: boolean): boolean;
export class SkillMemory {
  constructor(storage?: MemoryStore, options?: {key?: string; legacyKey?: string; migrateEffect?: (value: string) => Effect[]});
  readonly size: number;
  record(action: string, guards: readonly Atom[], effects: readonly Effect[], success: boolean): void;
  stats(action: string, facts: Facts): {ok: number; fail: number};
  rank(action: string, facts: Facts): number;
  outcomes(action: string, facts: Facts): Producer[];
  producers(output: string, facts?: Facts): Producer[];
  snapshot(): string;
  flush(): void;
}
