import { HarnessError } from "../../shared/errors.ts";
import type { RuntimeEventDispatcher } from "../events/dispatcher.ts";
import type { RunState } from "../events/types.ts";

const LEGAL_TRANSITIONS: Record<RunState, ReadonlySet<RunState>> = {
  IDLE: new Set(["PREPARING", "CANCELLED", "FAILED"]),
  PREPARING: new Set(["GENERATING", "COMPACTING", "CANCELLED", "FAILED"]),
  GENERATING: new Set(["VALIDATING", "RECOVERING", "COMPLETED", "CANCELLED", "FAILED"]),
  VALIDATING: new Set(["AWAITING_APPROVAL", "EXECUTING", "GENERATING", "CANCELLED", "FAILED"]),
  AWAITING_APPROVAL: new Set(["EXECUTING", "GENERATING", "CANCELLED", "FAILED"]),
  EXECUTING: new Set([
    "AWAITING_APPROVAL",
    "VALIDATING",
    "GENERATING",
    "COMPACTING",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
  ]),
  COMPACTING: new Set(["GENERATING", "PREPARING", "CANCELLED", "FAILED"]),
  RECOVERING: new Set(["GENERATING", "CANCELLED", "FAILED"]),
  COMPLETED: new Set([]),
  CANCELLED: new Set([]),
  FAILED: new Set([]),
};

export function isTerminalRunState(state: RunState): boolean {
  return state === "COMPLETED" || state === "CANCELLED" || state === "FAILED";
}

export class RunStateController {
  private current: RunState = "IDLE";

  constructor(
    private readonly sessionId: string,
    private readonly runId: string,
    private readonly events: RuntimeEventDispatcher,
  ) {}

  get state(): RunState {
    return this.current;
  }

  transition(next: RunState, detail?: string): void {
    if (this.current === next) return;
    const allowed = LEGAL_TRANSITIONS[this.current];
    if (!allowed.has(next)) {
      throw new HarnessError(
        "CONFLICT",
        `Illegal run state transition from ${this.current} to ${next}`,
      );
    }
    const prev = this.current;
    this.current = next;
    this.events.emit(
      "run.state.changed",
      this.sessionId,
      { from: prev, to: next, detail },
      this.runId,
    );
  }
}
