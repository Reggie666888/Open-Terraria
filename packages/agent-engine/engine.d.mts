import type {Atom, Facts, SkillMemory} from './memory.mjs';
export class ContractError extends Error {}
export interface Action {id: string; description: string; when: Atom[]; context?: string[]; observes?: string[]}
export interface GameInterface {game: string; version: string; rules: string; actions: Action[]; intents?: {id: string; description: string; fields: Record<string, string>}[]}
export interface Situation {goal: string; facts: Facts; allowed: string[]; target?: Atom}
export function readInterface(input: unknown): GameInterface;
export function readFacts(input: unknown): Facts;
export function readSituation(spec: GameInterface, input: unknown): Situation;
export function planFromExperience(memory: SkillMemory, actions: Pick<Action, 'id' | 'when'>[], facts: Facts, allowed: string[], target: Atom): string[] | undefined;
export function learnTransition(memory: SkillMemory, action: Action, before: Facts, after: Facts, success: boolean): boolean;
export function decide(spec: GameInterface, memory: SkillMemory, situation: Situation, propose?: (input: unknown) => Promise<string | undefined>): Promise<{action: string | null; source: string; path?: string[]}>;
