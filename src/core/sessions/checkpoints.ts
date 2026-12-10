import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { relative } from "node:path";
import { atomicWriteFile, isProbablyBinary } from "../../infrastructure/filesystem/safe-io.ts";
import type {
  CheckpointFileEntry,
  CheckpointRow,
  HarnessDatabase,
  SessionRecord,
} from "../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import { resolveCanonicalTarget } from "../permissions/engine.ts";
import type { NormalizedMessage } from "../providers/types.ts";

const MAX_CHECKPOINT_CONTENT_BYTES = 1024 * 1024;

function sha256Buffer(buf: Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

export interface RevertPreviewItem {
  relPath: string;
  action: "restore" | "delete" | "skip";
  conflict: boolean;
  reason?: string;
}

export interface RevertPreview {
  checkpoint: CheckpointRow;
  items: RevertPreviewItem[];
  hasConflicts: boolean;
}

export interface RevertResult {
  checkpointId: string;
  restoredFiles: string[];
  deletedFiles: string[];
  skippedFiles: string[];
  conflictsBypassed: string[];
}

interface PendingRunSnapshot {
  sessionId: string;
  workspaceRoot: string;
  entries: Map<string, CheckpointFileEntry>;
}

/**
 * Turn-level file checkpoint manager plus conversation session forking (/undo, /fork).
 */
export class CheckpointManager {
  private readonly pendingRuns = new Map<string, PendingRunSnapshot>();

  constructor(private readonly db: HarnessDatabase) {}

  recordPreEditPaths(
    sessionId: string,
    runId: string,
    workspaceRoot: string,
    canonicalPaths: readonly string[],
  ): void {
    let pending = this.pendingRuns.get(runId);
    if (!pending) {
      pending = {
        sessionId,
        workspaceRoot,
        entries: new Map(),
      };
      this.pendingRuns.set(runId, pending);
    }

    for (const rawPath of canonicalPaths) {
      const resolved = resolveCanonicalTarget(rawPath, workspaceRoot);
      const relPath = relative(workspaceRoot, resolved.canonicalPath).replace(/\\/g, "/");
      if (!relPath || relPath === "." || relPath.startsWith("..")) continue;
      if (pending.entries.has(relPath)) continue;

      if (!existsSync(resolved.canonicalPath)) {
        pending.entries.set(relPath, {
          relPath,
          existedBefore: false,
        });
        continue;
      }
      if (!statSync(resolved.canonicalPath).isFile()) {
        // Directories (e.g. mkdir) are not snapshotted as file byte payloads.
        continue;
      }

      const buf = readFileSync(resolved.canonicalPath);
      const binary = isProbablyBinary(buf);
      pending.entries.set(relPath, {
        relPath,
        existedBefore: true,
        beforeSha256: sha256Buffer(buf),
        beforeContent:
          !binary && buf.byteLength <= MAX_CHECKPOINT_CONTENT_BYTES
            ? buf.toString("utf8")
            : undefined,
      });
    }
  }

  finalizeRunCheckpoint(
    sessionId: string,
    runId: string,
    workspaceRoot: string,
    label: string,
    reportedChangedFiles: readonly string[] = [],
  ): CheckpointRow | undefined {
    const pending = this.pendingRuns.get(runId);
    this.pendingRuns.delete(runId);

    const fileMap = pending?.entries ?? new Map<string, CheckpointFileEntry>();
    for (const rel of reportedChangedFiles) {
      const normalized = rel.replace(/\\/g, "/");
      if (!normalized || fileMap.has(normalized)) continue;
      fileMap.set(normalized, {
        relPath: normalized,
        existedBefore: false,
      });
    }

    const finalFiles: CheckpointFileEntry[] = [];
    for (const entry of fileMap.values()) {
      const resolved = resolveCanonicalTarget(entry.relPath, workspaceRoot);
      const existsRaw = existsSync(resolved.canonicalPath);
      if (existsRaw && !statSync(resolved.canonicalPath).isFile()) {
        // Skip directories so mkdir inside workspace never crashes checkpoint hashing.
        continue;
      }
      let afterSha256: string | undefined;
      if (existsRaw) {
        afterSha256 = sha256Buffer(readFileSync(resolved.canonicalPath));
      }

      const actuallyChanged =
        entry.existedBefore !== existsRaw ||
        (entry.beforeSha256 !== undefined && entry.beforeSha256 !== afterSha256);
      if (actuallyChanged) {
        finalFiles.push({
          ...entry,
          afterSha256,
        });
      }
    }

    if (finalFiles.length === 0) {
      return undefined;
    }

    const row: CheckpointRow = {
      id: `cp_${randomUUID().slice(0, 12)}`,
      sessionId,
      runId,
      workspaceRoot,
      label: label.trim() || "Turn edit",
      files: finalFiles,
      createdAt: new Date().toISOString(),
    };
    this.db.saveCheckpoint(row);
    return row;
  }

  listCheckpoints(sessionId: string): CheckpointRow[] {
    return this.db.listCheckpoints(sessionId);
  }

  previewRevert(sessionId: string, checkpointId?: string): RevertPreview {
    const checkpoints = this.db.listCheckpoints(sessionId);
    if (checkpoints.length === 0) {
      throw new HarnessError("NOT_FOUND", `No checkpoints recorded for session "${sessionId}"`);
    }
    const target = checkpointId ? checkpoints.find((c) => c.id === checkpointId) : checkpoints[0];
    if (!target) {
      throw new HarnessError(
        "NOT_FOUND",
        `Checkpoint "${checkpointId}" not found in session "${sessionId}"`,
      );
    }

    const items: RevertPreviewItem[] = [];
    let hasConflicts = false;

    for (const file of target.files) {
      const resolved = resolveCanonicalTarget(file.relPath, target.workspaceRoot);
      const existsNow =
        existsSync(resolved.canonicalPath) && statSync(resolved.canonicalPath).isFile();
      const currentSha = existsNow ? sha256Buffer(readFileSync(resolved.canonicalPath)) : undefined;

      let conflict = false;
      let reason: string | undefined;
      if (file.afterSha256 !== undefined) {
        if (!existsNow) {
          conflict = true;
          reason = "File was deleted externally after the checkpoint";
        } else if (currentSha !== file.afterSha256) {
          conflict = true;
          reason = "File was modified externally after the checkpoint";
        }
      } else if (existsNow) {
        conflict = true;
        reason = "File was created externally after the checkpoint";
      }

      if (file.existedBefore && file.beforeContent === undefined) {
        items.push({
          relPath: file.relPath,
          action: "skip",
          conflict: true,
          reason: "Pre-edit snapshot exceeded 1 MiB or was binary and cannot be safely restored",
        });
        hasConflicts = true;
        continue;
      }

      if (conflict) {
        hasConflicts = true;
      }

      items.push({
        relPath: file.relPath,
        action: file.existedBefore ? "restore" : "delete",
        conflict,
        reason,
      });
    }

    return {
      checkpoint: target,
      items,
      hasConflicts,
    };
  }

  applyRevert(
    sessionId: string,
    options?: { checkpointId?: string; force?: boolean },
  ): RevertResult {
    const preview = this.previewRevert(sessionId, options?.checkpointId);
    if (preview.hasConflicts && !options?.force) {
      const conflicting = preview.items
        .filter((i) => i.conflict)
        .map((i) => `${i.relPath} (${i.reason ?? "modified externally"})`);
      throw new HarnessError(
        "CONFLICT",
        `Cannot cleanly revert checkpoint ${preview.checkpoint.id} because external changes would be overwritten: ${conflicting.join("; ")}. Pass force=true to overwrite.`,
        {
          details: {
            checkpointId: preview.checkpoint.id,
            conflicts: preview.items.filter((i) => i.conflict),
          },
        },
      );
    }

    const restoredFiles: string[] = [];
    const deletedFiles: string[] = [];
    const skippedFiles: string[] = [];
    const conflictsBypassed: string[] = [];

    for (const item of preview.items) {
      const entry = preview.checkpoint.files.find((f) => f.relPath === item.relPath);
      if (!entry) continue;
      if (item.action === "skip") {
        skippedFiles.push(item.relPath);
        continue;
      }
      if (item.conflict) {
        conflictsBypassed.push(item.relPath);
      }

      const resolved = resolveCanonicalTarget(entry.relPath, preview.checkpoint.workspaceRoot);
      if (item.action === "restore") {
        if (entry.beforeContent === undefined) {
          skippedFiles.push(item.relPath);
          continue;
        }
        atomicWriteFile(resolved.canonicalPath, entry.beforeContent);
        restoredFiles.push(item.relPath);
      } else if (item.action === "delete") {
        if (existsSync(resolved.canonicalPath)) {
          unlinkSync(resolved.canonicalPath);
        }
        deletedFiles.push(item.relPath);
      }
    }

    this.db.deleteCheckpoint(preview.checkpoint.id);

    return {
      checkpointId: preview.checkpoint.id,
      restoredFiles,
      deletedFiles,
      skippedFiles,
      conflictsBypassed,
    };
  }

  forkSession(sessionId: string, options?: { upToSeq?: number; title?: string }): SessionRecord {
    const parent = this.db.getSession(sessionId);
    if (!parent) {
      throw new HarnessError("NOT_FOUND", `Session "${sessionId}" not found`);
    }

    const now = new Date().toISOString();
    const forked: SessionRecord = {
      id: `sess_${randomUUID().slice(0, 12)}`,
      title: options?.title?.trim() || `${parent.title} (fork)`,
      workspaceRoot: parent.workspaceRoot,
      profile: "coding",
      mode: parent.mode,
      providerId: parent.providerId,
      modelId: parent.modelId,
      createdAt: now,
      updatedAt: now,
    };
    this.db.createSession(forked);

    const copiedSequences = new Map<number, number>();
    for (const row of this.db.getAllMessages(sessionId)) {
      if (options?.upToSeq !== undefined && row.seq > options.upToSeq) {
        continue;
      }
      const message: NormalizedMessage = {
        role: row.role,
        content: JSON.parse(row.contentJson) as NormalizedMessage["content"],
        providerMetadata: row.providerMetadataJson
          ? (JSON.parse(row.providerMetadataJson) as Record<string, unknown>)
          : undefined,
      };
      copiedSequences.set(row.seq, this.db.appendMessage(forked.id, message).seq);
    }

    for (const summary of this.db.listContextSummaries(sessionId)) {
      // A summary that extends past the fork point could reveal later turns.
      // In that case the copied original messages remain active instead.
      if (options?.upToSeq !== undefined && summary.toSeq > options.upToSeq) continue;
      const copied = [...copiedSequences]
        .filter(([seq]) => seq >= summary.fromSeq && seq <= summary.toSeq)
        .map(([, seq]) => seq);
      if (copied.length > 0) {
        this.db.saveContextSummary(
          forked.id,
          copied[0] as number,
          copied[copied.length - 1] as number,
          summary.summaryText,
        );
      }
    }

    return this.db.getSession(forked.id) ?? forked;
  }
}
