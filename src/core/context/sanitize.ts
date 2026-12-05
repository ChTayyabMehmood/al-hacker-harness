/**
 * Cross-provider message & reasoning metadata sanitization when switching providers/models mid-session.
 *
 * Adapted patterns from:
 * - OpenCode (`packages/core/src/session/thinking-signature.ts`, b1134be8, MIT)
 * - OpenClaw (`packages/ai/src/transcript-transform.ts`, 52248514, MIT)
 */

import type { NormalizedMessage, NormalizedMessagePart } from "../providers/types.ts";

export function sanitizeMessagesForProvider(
  messages: NormalizedMessage[],
  targetProviderId: string,
  targetModelId: string,
): NormalizedMessage[] {
  return messages.map((msg) => {
    const sourceProvider =
      typeof msg.providerMetadata?.providerId === "string"
        ? msg.providerMetadata.providerId
        : undefined;
    const sourceModel =
      typeof msg.providerMetadata?.modelId === "string" ? msg.providerMetadata.modelId : undefined;
    const sameProvider =
      sourceProvider === undefined ||
      (sourceProvider === targetProviderId &&
        (sourceModel === undefined || sourceModel === targetModelId));

    if (typeof msg.content === "string") {
      return sameProvider ? msg : { role: msg.role, content: msg.content };
    }

    const sanitizedParts: NormalizedMessagePart[] = [];
    for (const part of msg.content) {
      if (part.type === "reasoning") {
        // Never send foreign/unsigned reasoning blocks to a different provider
        if (!sameProvider) {
          continue;
        }
        sanitizedParts.push(part);
        continue;
      }
      if (part.type === "tool-call") {
        if (!sameProvider) {
          const { providerMetadata: _pm, ...cleanTool } = part;
          sanitizedParts.push(cleanTool);
        } else {
          sanitizedParts.push(part);
        }
        continue;
      }
      sanitizedParts.push(part);
    }

    if (msg.role === "assistant" && sanitizedParts.length === 0) {
      sanitizedParts.push({ type: "text", text: "" });
    }

    return sameProvider
      ? { ...msg, content: sanitizedParts }
      : { role: msg.role, content: sanitizedParts };
  });
}
