/**
 * Provider error classification and bounded Retry-After timing helpers.
 *
 * Adapted patterns from:
 * - OpenCode (`packages/ai/src/provider-error.ts`, commit b1134be8, MIT)
 * - OpenClaw (`packages/ai/src/internal/retry-after.ts`, commit 52248514, MIT)
 */

import { HarnessError } from "../../shared/errors.ts";
import { redactSecrets } from "../../shared/sanitize.ts";
import type { ConnectionVerificationState } from "./types.ts";

const RETRY_AFTER_MAX_MS = 15 * 60 * 1000;

const CONTEXT_OVERFLOW_PATTERNS: ReadonlyArray<RegExp> = [
  /prompt is too long/i,
  /input is too long for (?:the )?(?:requested|selected) model/i,
  /input tokens exceeds? the model'?s? context limit/i,
  /exceeded this model context window limit/i,
  /exceeds the context window/i,
  /exceeds (?:the )?(?:model'?s )?maximum context length/i,
  /input token count.*exceeds the maximum/i,
  /maximum context length is \d+ tokens/i,
  /context window exceeded/i,
  /context[_ ]length[_ ]exceeded/i,
  /model_context_window_exceeded/i,
  /prompt (?:too long|exceeds max length)/i,
  /too many tokens/i,
  /request_too_large/i,
];

const CONTEXT_OVERFLOW_EXCLUSIONS: ReadonlyArray<RegExp> = [
  /rate limit/i,
  /too many requests/i,
  /max[_ ]tokens must be less than/i,
  /too many tokens(?: per day)?, please wait/i,
];

const QUOTA_ERROR_CODES = new Set([
  "insufficient_quota",
  "insufficient_balance",
  "usage_not_included",
  "billing_error",
  "gousagelimiterror",
  "budgetlimiterror",
  "freeusagelimiterror",
  "creditlimitexceeded",
]);

const QUOTA_MESSAGE_PATTERN =
  /insufficient[_\s-]?(?:balance|credits?|quota|funds)|credit\s+balance\s+is\s+too\s+low|billing|payment\s+required|out\s+of\s+credits/i;

const AUTH_ERROR_CODES = new Set([
  "authentication_error",
  "invalid_api_key",
  "permission_error",
  "permission_denied",
  "api_key_invalid",
]);

export function isContextOverflowMessage(message: string): boolean {
  if (CONTEXT_OVERFLOW_EXCLUSIONS.some((pattern) => pattern.test(message))) {
    return false;
  }
  return CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message));
}

export function parseRetryAfterMs(
  headers: Headers | undefined,
  nowMs = Date.now(),
): number | undefined {
  if (!headers) return undefined;

  const retryAfterMsRaw = headers.get("retry-after-ms")?.trim();
  if (retryAfterMsRaw && /^\d+(?:\.\d+)?$/.test(retryAfterMsRaw)) {
    const parsed = Math.ceil(Number(retryAfterMsRaw));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(parsed, RETRY_AFTER_MAX_MS);
    }
  }

  const retryAfterRaw = headers.get("retry-after")?.trim();
  if (retryAfterRaw) {
    if (/^\d+(?:\.\d+)?$/.test(retryAfterRaw)) {
      const secs = Number(retryAfterRaw);
      if (Number.isFinite(secs) && secs > 0) {
        return Math.min(Math.ceil(secs * 1000), RETRY_AFTER_MAX_MS);
      }
    }
    const parsedDateMs = Date.parse(retryAfterRaw);
    if (Number.isFinite(parsedDateMs) && parsedDateMs > nowMs) {
      return Math.min(parsedDateMs - nowMs, RETRY_AFTER_MAX_MS);
    }
  }

  return undefined;
}

export interface ParsedProviderErrorBody {
  message: string;
  code?: string;
  type?: string;
}

export function parseProviderErrorBody(bodyText: string): ParsedProviderErrorBody {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return { message: "Empty error response" };
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const errObj =
      parsed.error && typeof parsed.error === "object"
        ? (parsed.error as Record<string, unknown>)
        : parsed;
    const message =
      typeof errObj.message === "string"
        ? errObj.message
        : typeof parsed.message === "string"
          ? parsed.message
          : typeof errObj.detail === "string"
            ? errObj.detail
            : trimmed.slice(0, 280);
    const codeRaw =
      typeof errObj.code === "string"
        ? errObj.code
        : typeof parsed.code === "string"
          ? parsed.code
          : undefined;
    const typeRaw =
      typeof errObj.type === "string"
        ? errObj.type
        : typeof errObj.status === "string"
          ? errObj.status
          : undefined;

    // Extract Google INVALID_ARGUMENT reason details when present
    let reason: string | undefined;
    if (Array.isArray(errObj.details)) {
      for (const detail of errObj.details) {
        if (
          detail &&
          typeof detail === "object" &&
          typeof (detail as { reason?: unknown }).reason === "string"
        ) {
          reason = (detail as { reason: string }).reason;
          break;
        }
      }
    }

    return {
      message,
      code: (reason ?? codeRaw)?.toLowerCase(),
      type: typeRaw?.toLowerCase(),
    };
  } catch {
    return { message: trimmed.slice(0, 280) };
  }
}

export function classifyHttpError(input: {
  status: number;
  bodyText: string;
  headers?: Headers;
  providerName: string;
  secrets?: readonly string[];
}): {
  error: HarnessError;
  verificationStatus: ConnectionVerificationState;
  retryAfterMs?: number;
} {
  const parsed = parseProviderErrorBody(input.bodyText);
  const safeMsg = redactSecrets(parsed.message, input.secrets ?? []);
  const code = parsed.code ?? "";
  const type = parsed.type ?? "";
  const retryAfterMs = parseRetryAfterMs(input.headers);

  if (
    input.status === 402 ||
    QUOTA_ERROR_CODES.has(code) ||
    QUOTA_ERROR_CODES.has(type) ||
    QUOTA_MESSAGE_PATTERN.test(safeMsg)
  ) {
    return {
      verificationStatus: "insufficient_credits",
      error: new HarnessError(
        "INSUFFICIENT_CREDITS",
        `${input.providerName} account has insufficient credits or quota (HTTP ${input.status}): ${safeMsg}`,
        {
          retryable: false,
          details: { httpStatus: input.status, providerCode: code || type || undefined },
        },
      ),
    };
  }

  if (
    input.status === 401 ||
    input.status === 403 ||
    AUTH_ERROR_CODES.has(code) ||
    AUTH_ERROR_CODES.has(type)
  ) {
    return {
      verificationStatus: "auth_failed",
      error: new HarnessError(
        "AUTH_ERROR",
        `${input.providerName} authentication failed (HTTP ${input.status}): ${safeMsg}`,
        {
          retryable: false,
          details: { httpStatus: input.status, providerCode: code || type || undefined },
        },
      ),
    };
  }

  if (input.status === 429) {
    return {
      verificationStatus: "rate_limited",
      retryAfterMs,
      error: new HarnessError(
        "RATE_LIMIT",
        `${input.providerName} rate limit exceeded (HTTP 429): ${safeMsg}`,
        {
          retryable: true,
          details: { httpStatus: 429, retryAfterMs },
        },
      ),
    };
  }

  if (isContextOverflowMessage(safeMsg) || input.status === 413) {
    return {
      verificationStatus: "discovery_verified",
      error: new HarnessError(
        "CONTEXT_OVERFLOW",
        `${input.providerName} context window exceeded (HTTP ${input.status}): ${safeMsg}`,
        {
          retryable: false,
          details: { httpStatus: input.status },
        },
      ),
    };
  }

  if (input.status >= 500) {
    return {
      verificationStatus: "unreachable",
      retryAfterMs,
      error: new HarnessError(
        "NETWORK_ERROR",
        `${input.providerName} server error (HTTP ${input.status}): ${safeMsg}`,
        {
          retryable: true,
          details: { httpStatus: input.status, retryAfterMs },
        },
      ),
    };
  }

  return {
    verificationStatus: "unreachable",
    error: new HarnessError(
      "PROTOCOL_ERROR",
      `${input.providerName} request rejected (HTTP ${input.status}): ${safeMsg}`,
      {
        retryable: false,
        details: { httpStatus: input.status, providerCode: code || type || undefined },
      },
    ),
  };
}

export function classifyThrownError(
  err: unknown,
  providerName: string,
  options?: { timedOut?: boolean; secrets?: readonly string[] },
): HarnessError {
  if (err instanceof HarnessError) {
    return err;
  }
  if (options?.timedOut) {
    return new HarnessError("TIMEOUT", `${providerName} stream inactivity timeout`, {
      retryable: true,
      cause: err,
    });
  }
  if (err instanceof DOMException && err.name === "AbortError") {
    return new HarnessError("CANCELLED", `${providerName} request cancelled`, {
      retryable: false,
      cause: err,
    });
  }
  if (err instanceof Error) {
    const safeMsg = redactSecrets(err.message, options?.secrets ?? []);
    if (/abort/i.test(err.name) || /aborted/i.test(safeMsg)) {
      return new HarnessError("CANCELLED", safeMsg, { retryable: false, cause: err });
    }
    if (/timeout|etimedout/i.test(safeMsg)) {
      return new HarnessError("TIMEOUT", safeMsg, { retryable: true, cause: err });
    }
    if (/fetch|network|econn|enotfound|eai_again|ehostunreach|enetunreach|socket/i.test(safeMsg)) {
      return new HarnessError("NETWORK_ERROR", safeMsg, { retryable: true, cause: err });
    }
    if (isContextOverflowMessage(safeMsg)) {
      return new HarnessError("CONTEXT_OVERFLOW", safeMsg, { retryable: false, cause: err });
    }
    return new HarnessError("PROTOCOL_ERROR", safeMsg, { retryable: false, cause: err });
  }
  return new HarnessError("PROTOCOL_ERROR", redactSecrets(String(err), options?.secrets ?? []), {
    retryable: false,
  });
}
