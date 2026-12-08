export interface RoutinePlan<S, C> {
  readonly steps: readonly S[];
  readonly check: C;
}
export interface RoutineTrial<S, C> extends RoutinePlan<S, C> {
  record(index: number, success: boolean): boolean;
}
export interface RoutineSnapshot<S, C> {
  version: 1;
  scope: string;
  routines: (RoutinePlan<S, C> & {goal: string; alias?: string})[];
}
export class RoutineBook<S, C> {
  constructor(options: {
    scope: string;
    readStep: (value: unknown) => S | undefined;
    readCheck: (value: unknown, steps: readonly S[], goal: string) => C | undefined;
  }, saved?: unknown);
  start(expression: string, proposal: unknown): RoutineTrial<S, C> | undefined;
  finish(trial: RoutineTrial<S, C>, verified: boolean, playerAlias?: string): boolean;
  recall(expression: string): RoutinePlan<S, C> | undefined;
  snapshot(): RoutineSnapshot<S, C>;
}
