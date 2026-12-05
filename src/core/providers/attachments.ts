import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { HarnessError } from "../../shared/errors.ts";
import { isSensitiveTarget, resolveCanonicalTarget } from "../permissions/engine.ts";
import type { NormalizedMessagePart } from "./types.ts";

const MAX_IMAGE_ATTACHMENT_BYTES = 5 * 1024 * 1024;

const EXT_TO_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export type ImageAttachmentPart = Extract<NormalizedMessagePart, { type: "image" }>;

export function loadImageAttachment(filePath: string, workspaceRoot: string): ImageAttachmentPart {
  const resolved = resolveCanonicalTarget(filePath, workspaceRoot);
  if (isSensitiveTarget(resolved.canonicalPath)) {
    throw new HarnessError("PERMISSION_DENIED", `Refusing to attach sensitive file: ${filePath}`);
  }
  if (!existsSync(resolved.canonicalPath)) {
    throw new HarnessError("NOT_FOUND", `Attachment not found: ${filePath}`);
  }
  const st = statSync(resolved.canonicalPath);
  if (!st.isFile()) {
    throw new HarnessError("VALIDATION_ERROR", `Attachment is not a file: ${filePath}`);
  }
  if (st.size === 0) {
    throw new HarnessError("VALIDATION_ERROR", `Attachment is empty: ${filePath}`);
  }
  if (st.size > MAX_IMAGE_ATTACHMENT_BYTES) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      `Attachment exceeds ${MAX_IMAGE_ATTACHMENT_BYTES} byte limit: ${filePath}`,
    );
  }

  const ext = extname(resolved.canonicalPath).toLowerCase();
  const mimeType = EXT_TO_MIME[ext];
  if (!mimeType) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      `Unsupported image attachment extension "${ext || "(none)"}". Supported: .png, .jpg, .jpeg, .webp, .gif`,
    );
  }

  const buf = readFileSync(resolved.canonicalPath);
  return {
    type: "image",
    mimeType,
    dataBase64: buf.toString("base64"),
    filename: basename(resolved.canonicalPath),
  };
}

export function buildUserMessageContent(
  prompt: string,
  attachments: readonly ImageAttachmentPart[] = [],
): string | NormalizedMessagePart[] {
  if (attachments.length === 0) {
    return prompt;
  }
  return [{ type: "text", text: prompt }, ...attachments];
}

export function messageHasImages(content: string | NormalizedMessagePart[]): boolean {
  if (typeof content === "string") return false;
  return content.some((part) => part.type === "image");
}
