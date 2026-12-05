import type { RunOutcomeKind } from "../core/events/types.ts";

export const EXIT_CODE = {
  SUCCESS: 0,
  FAILURE: 1,
  CONFIG_ERROR: 2,
  APPROVAL_REQUIRED: 3,
  BUDGET_OR_PARTIAL: 4,
  CANCELLED: 130,
} as const;

export function outcomeToExitCode(outcome: RunOutcomeKind): number {
  switch (outcome) {
    case "completed":
      return EXIT_CODE.SUCCESS;
    case "approval_required":
    case "input_required":
      return EXIT_CODE.APPROVAL_REQUIRED;
    case "partial_limit":
      return EXIT_CODE.BUDGET_OR_PARTIAL;
    case "cancelled":
      return EXIT_CODE.CANCELLED;
    case "failed":
    case "interrupted":
      return EXIT_CODE.FAILURE;
  }
}
