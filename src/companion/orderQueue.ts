import type { CompanionAction } from './CompanionActor';
import type { StructureOffset } from './structure';

/** Unrecognized proposals are saved for clarification and never sent to the actor. */
export interface CompanionOrderStep {
  kind: CompanionAction | 'unresolved';
  item?: string;
  quantity?: number;
  requestedKind?: string;
  pattern?:StructureOffset[];
}

export interface LessonCheck {kind:'structure'|'action'; step:number; condition?:'habitable'}
export interface LessonMilestone {objective:string;remaining:string}
export interface VerifiedStage extends LessonMilestone {
  goal:string;
  steps:readonly CompanionOrderStep[];
  evidence:string;
}
export interface LessonProgress {
  goal:string;
  steps:readonly CompanionOrderStep[];
  check:LessonCheck;
  count:number;
  revisions:number;
  milestone?:LessonMilestone;
}

export interface CompanionOrderCheckpoint {
  goal: string;
  current: CompanionOrderStep;
  completed: string[];
  executed?: CompanionOrderStep[];
  blocked?: string;
  receipt?: {outcome: 'done' | 'failed'; status: string};
}
