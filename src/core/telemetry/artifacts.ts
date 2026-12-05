import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArtifactStoreRef } from "../../core/tools/types.ts";
import { HarnessError } from "../../shared/errors.ts";
import { redactSecrets, sanitizeTerminalText } from "../../shared/sanitize.ts";
import { getDefaultDataDir } from "../../infrastructure/credentials/store.ts";
import type { HarnessDatabase } from "../../infrastructure/database/sqlite.ts";

export class LocalArtifactStore {
  private readonly baseDir: string;

  constructor(
    private readonly db: HarnessDatabase,
    options?: { baseDir?: string },
  ) {
    this.baseDir = options?.baseDir ?? join(getDefaultDataDir(), "artifacts");
  }

  forSession(
    sessionId: string,
    runId?: string,
    knownSecrets: readonly string[] = [],
  ): ArtifactStoreRef {
    return {
      saveText: (kind: string, content: string) => {
        const artifactId = `art_${randomUUID().slice(0, 12)}`;
        const sessionDir = join(this.baseDir, sessionId);
        mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
        const filePath = join(sessionDir, `${artifactId}.txt`);
        const safeContent = sanitizeTerminalText(redactSecrets(content, knownSecrets));
        const bytes = Buffer.byteLength(safeContent, "utf8");
        writeFileSync(filePath, safeContent, { encoding: "utf8", mode: 0o600 });

        this.db.saveArtifactRecord({
          id: artifactId,
          sessionId,
          runId,
          kind,
          path: filePath,
          bytes,
          createdAt: new Date().toISOString(),
        });

        return { artifactId, path: filePath, bytes };
      },
    };
  }

  readArtifactSlice(params: {
    artifactId: string;
    sessionId: string;
    offset?: number;
    limit?: number;
  }): { artifactId: string; kind: string; totalBytes: number; content: string; hasMore: boolean } {
    const row = this.db.getArtifactRecord(params.artifactId);
    if (!row) {
      throw new HarnessError("NOT_FOUND", `Artifact "${params.artifactId}" not found`);
    }
    if (row.sessionId !== params.sessionId) {
      throw new HarnessError(
        "PERMISSION_DENIED",
        `Artifact "${params.artifactId}" does not belong to the active session`,
      );
    }
    if (!existsSync(row.path)) {
      throw new HarnessError(
        "NOT_FOUND",
        `Artifact file missing on disk for "${params.artifactId}"`,
      );
    }
    const full = readFileSync(row.path, "utf8");
    const offset = Math.max(0, params.offset ?? 0);
    const limit = Math.min(20_000, Math.max(1, params.limit ?? 8_000));
    const slice = full.slice(offset, offset + limit);
    return {
      artifactId: row.id,
      kind: row.kind,
      totalBytes: row.bytes,
      content: slice,
      hasMore: offset + slice.length < full.length,
    };
  }

  deleteSessionArtifacts(sessionId: string): void {
    const sessionDir = join(this.baseDir, sessionId);
    if (existsSync(sessionDir)) {
      rmSync(sessionDir, { recursive: true, force: true });
    }
  }
}
