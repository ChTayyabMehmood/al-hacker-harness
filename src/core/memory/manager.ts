import { randomUUID } from "node:crypto";
import type { AgentProfileId } from "../../config/schema.ts";
import type { HarnessDatabase, MemoryRow } from "../../infrastructure/database/sqlite.ts";
import { HarnessError } from "../../shared/errors.ts";
import { redactSecrets } from "../../shared/sanitize.ts";

const SECRET_LIKE_RE =
  /\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{12,})\b/;

export class MemoryManager {
  constructor(private readonly db: HarnessDatabase) {}

  save(params: {
    id?: string;
    scope: "project" | "user" | "task";
    workspaceRoot?: string;
    title: string;
    content: string;
    knownSecrets?: readonly string[];
  }): MemoryRow {
    if (SECRET_LIKE_RE.test(params.content)) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        "Refusing to store secret-like credentials in persistent memory",
      );
    }
    const cleanContent = redactSecrets(params.content, params.knownSecrets ?? []);
    const cleanTitle = redactSecrets(params.title, params.knownSecrets ?? []);
    if (params.scope === "project" && !params.workspaceRoot) {
      throw new HarnessError("VALIDATION_ERROR", "Project memory requires workspaceRoot");
    }

    return this.db.upsertMemory({
      id: params.id ?? `mem_${randomUUID().slice(0, 12)}`,
      scope: params.scope,
      workspaceRoot: params.scope === "project" ? (params.workspaceRoot ?? null) : null,
      title: cleanTitle,
      content: cleanContent,
    });
  }

  searchForContext(params: {
    profile: AgentProfileId;
    workspaceRoot: string;
    query?: string;
    limit?: number;
  }): MemoryRow[] {
    if (params.profile === "unified") {
      // A unified agent may need both durable project knowledge and personal
      // preferences. Merge both scopes deterministically, project first.
      const limit = params.limit ?? 6;
      const project = this.db.searchMemories({
        query: params.query,
        scope: "project",
        workspaceRoot: params.workspaceRoot,
        limit,
      });
      const seen = new Set(project.map((m) => m.id));
      const user = this.db
        .searchMemories({ query: params.query, scope: "user", limit })
        .filter((m) => !seen.has(m.id));
      return [...project, ...user].slice(0, limit);
    }
    if (params.profile === "coding") {
      // Coding context receives only project-scoped memories matching this workspace (plus task memories if requested).
      return this.db.searchMemories({
        query: params.query,
        scope: "project",
        workspaceRoot: params.workspaceRoot,
        limit: params.limit ?? 6,
      });
    }
    // Personal profile receives user-scoped memories; never pulls coding project memories from other repos.
    return this.db.searchMemories({
      query: params.query,
      scope: "user",
      limit: params.limit ?? 6,
    });
  }

  listAll(options?: {
    query?: string;
    scope?: "project" | "user" | "task";
    workspaceRoot?: string;
  }): MemoryRow[] {
    return this.db.searchMemories(options ?? {});
  }

  delete(memoryId: string): boolean {
    return this.db.deleteMemory(memoryId);
  }
}
