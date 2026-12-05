export type HarnessErrorCode =
  | "AUTH_ERROR"
  | "INSUFFICIENT_CREDITS"
  | "RATE_LIMIT"
  | "CONTEXT_OVERFLOW"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "PROTOCOL_ERROR"
  | "UNSUPPORTED_CAPABILITY"
  | "VALIDATION_ERROR"
  | "PERMISSION_DENIED"
  | "APPROVAL_REQUIRED"
  | "CANCELLED"
  | "BUDGET_EXCEEDED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INTERNAL_ERROR";

export class HarnessError extends Error {
  public readonly code: HarnessErrorCode;
  public readonly retryable: boolean;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: HarnessErrorCode,
    message: string,
    options?: { retryable?: boolean; details?: Record<string, unknown>; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "HarnessError";
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.details = options?.details;
  }
}
