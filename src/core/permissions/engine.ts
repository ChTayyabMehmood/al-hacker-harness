import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { CodingMode } from "../../config/schema.ts";
import { classifyCommand } from "../../infrastructure/process/runner.ts";
import type { PermissionEvaluation, PermissionRequest } from "./types.ts";

const SENSITIVE_BASENAMES = new Set([
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  ".npmrc",
  ".pypirc",
  ".netrc",
  "credentials.json",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
]);

const SENSITIVE_PATH_SEGMENTS = [
  `${sep}.ssh${sep}`,
  `${sep}.aws${sep}`,
  `${sep}.gnupg${sep}`,
  `${sep}.git${sep}config`,
  `${sep}.alhacker${sep}credentials.json`,
];

export function expandHomePath(inputPath: string): string {
  if (inputPath === "~") return homedir();
  if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
    return resolve(homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function formatTargetPath(
  resolved: { canonicalPath: string; insideWorkspace: boolean },
  workspaceRoot: string,
  fallback: string,
): string {
  if (!resolved.insideWorkspace) {
    return resolved.canonicalPath;
  }
  return relative(workspaceRoot, resolved.canonicalPath).replace(/\\/g, "/") || fallback;
}

export function resolveCanonicalTarget(
  inputPath: string,
  workspaceRoot: string,
): { canonicalPath: string; insideWorkspace: boolean; isSymlinkEscape: boolean } {
  const realRoot = realpathSync(resolve(workspaceRoot));
  const expanded = expandHomePath(inputPath);
  const candidate = isAbsolute(expanded) ? resolve(expanded) : resolve(realRoot, expanded);

  if (existsSync(candidate)) {
    const realTarget = realpathSync(candidate);
    const rel = relative(realRoot, realTarget);
    const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
    let isSymlink = false;
    try {
      isSymlink = lstatSync(candidate).isSymbolicLink();
    } catch {
      isSymlink = false;
    }
    return {
      canonicalPath: realTarget,
      insideWorkspace: inside,
      isSymlinkEscape: isSymlink && !inside,
    };
  }

  // Walk upward to nearest existing ancestor so new files still enforce symlink containment.
  let probe = dirname(candidate);
  const tailSegments: string[] = [candidate.slice(probe.length).replace(/^[/\\]+/, "")];
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    tailSegments.unshift(probe.slice(parent.length).replace(/^[/\\]+/, ""));
    probe = parent;
  }

  const realAncestor = existsSync(probe) ? realpathSync(probe) : probe;
  const canonicalPath = resolve(realAncestor, ...tailSegments.filter((s) => s.length > 0));
  const rel = relative(realRoot, canonicalPath);
  const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  return {
    canonicalPath,
    insideWorkspace: inside,
    isSymlinkEscape: !inside && candidate.startsWith(realRoot),
  };
}

export function isSensitiveTarget(canonicalPath: string): boolean {
  const normalized = canonicalPath.toLowerCase();
  const base = canonicalPath.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  if (SENSITIVE_BASENAMES.has(base) || base.startsWith(".env.")) {
    return true;
  }
  for (const seg of SENSITIVE_PATH_SEGMENTS) {
    if (normalized.includes(seg.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export interface SessionRule {
  ruleKey: string;
  sessionId: string;
  profile: string;
  mode: CodingMode;
  grantedAt: string;
}

export class PermissionEngine {
  private readonly sessionRules = new Map<string, SessionRule>();

  buildRuleKey(req: PermissionRequest): string {
    return `${req.profile}:${req.mode}:${req.toolName}:${req.category}:${req.operation}:${req.canonicalPath ?? req.target}`;
  }

  grantSessionRule(req: PermissionRequest): void {
    const key = this.buildRuleKey(req);
    this.sessionRules.set(key, {
      ruleKey: key,
      sessionId: req.sessionId,
      profile: req.profile,
      mode: req.mode,
      grantedAt: new Date().toISOString(),
    });
  }

  listSessionRules(sessionId?: string): SessionRule[] {
    const rules = [...this.sessionRules.values()];
    return sessionId ? rules.filter((r) => r.sessionId === sessionId) : rules;
  }

  revokeSessionRule(ruleKey: string): boolean {
    return this.sessionRules.delete(ruleKey);
  }

  clearSessionRules(sessionId: string): void {
    for (const [k, rule] of this.sessionRules.entries()) {
      if (rule.sessionId === sessionId) {
        this.sessionRules.delete(k);
      }
    }
  }

  evaluate(req: PermissionRequest): PermissionEvaluation {
    const ruleKey = this.buildRuleKey(req);

    // 1. Unknown category or missing target always fails closed.
    if (req.category === "unknown" || !req.target.trim()) {
      return {
        decision: "deny",
        reason: "Unknown action category or empty target fails closed",
        scope: "denied",
        ruleKey,
        canApproveSession: false,
      };
    }

    // 2. Sensitive credential/secret targets are denied by default.
    if (req.canonicalPath && isSensitiveTarget(req.canonicalPath)) {
      return {
        decision: "deny",
        reason: `Access to sensitive credential resource (${req.target}) is denied by default`,
        scope: "sensitive-resource",
        ruleKey,
        canApproveSession: false,
      };
    }

    // 3. Plan mode enforces read-only operations.
    if (req.profile === "coding" && req.mode === "plan") {
      if (req.category === "write" || req.category === "delete" || req.category === "execute") {
        return {
          decision: "deny",
          reason: `Action "${req.operation}" is not permitted in Plan mode (read-only). Switch to Build mode (/build or Shift+Tab) in this session to execute mutating actions.`,
          scope: "plan-mode-readonly",
          ruleKey,
          canApproveSession: false,
        };
      }
    }

    // 3b. Execute commands: classify risk deterministically inside permission engine.
    if (req.category === "execute") {
      const cmdClass = classifyCommand(req.target);
      if (cmdClass.privilegeEscalation || cmdClass.destructive) {
        return {
          decision: "deny",
          reason: `Command blocked by security policy (${cmdClass.scope}): ${req.target}`,
          scope: cmdClass.scope,
          ruleKey,
          canApproveSession: false,
        };
      }
      if (cmdClass.canApproveSession && this.sessionRules.has(ruleKey)) {
        return {
          decision: "allow",
          reason: "Authorized by matching session command rule",
          scope: `session:${cmdClass.scope}`,
          ruleKey,
          canApproveSession: true,
        };
      }
      return {
        decision: "ask",
        reason: req.reason || `Command execution requires authorization`,
        scope: cmdClass.scope,
        ruleKey,
        canApproveSession: cmdClass.canApproveSession && (req.canApproveSession ?? true),
      };
    }

    // 4. Symlink escape or path outside trusted workspace.
    if (req.canonicalPath) {
      const resolved = resolveCanonicalTarget(req.canonicalPath, req.workspaceRoot);
      if (resolved.isSymlinkEscape) {
        return {
          decision: "deny",
          reason: `Symlink escape outside workspace root blocked (${req.target})`,
          scope: "workspace-boundary",
          ruleKey,
          canApproveSession: false,
        };
      }
      if (!resolved.insideWorkspace) {
        // Outside workspace never auto-allows. Authorized read/write actions may be granted per-target or for session.
        const canSessionApprove = req.category !== "delete" && req.canApproveSession !== false;
        const hasSessionGrant = this.sessionRules.has(ruleKey);
        if (hasSessionGrant && canSessionApprove) {
          return {
            decision: "allow",
            reason: `Authorized by session rule for external ${req.category}`,
            scope: `external:${req.canonicalPath}`,
            ruleKey,
            canApproveSession: false,
          };
        }
        return {
          decision: "ask",
          reason: `Target "${req.target}" resolves outside workspace root (${req.workspaceRoot})`,
          scope: `outside-workspace:${req.canonicalPath}`,
          ruleKey,
          canApproveSession: canSessionApprove,
        };
      }
    }

    // 5. Read and search inside workspace are allowed by default.
    if (req.category === "read" || req.category === "search") {
      return {
        decision: "allow",
        reason: "Read/search inside trusted workspace is allowed",
        scope: `workspace:${req.workspaceRoot}`,
        ruleKey,
        canApproveSession: false,
      };
    }

    // 6. Check explicit session-scoped rule for matching write/execute/network.
    if (req.canApproveSession !== false && this.sessionRules.has(ruleKey)) {
      return {
        decision: "allow",
        reason: "Authorized by matching session approval rule",
        scope: `session:${req.operation}`,
        ruleKey,
        canApproveSession: true,
      };
    }

    // 7. Destructive deletes never allow session-wide blanket approval.
    if (req.category === "delete") {
      return {
        decision: "ask",
        reason: req.reason || `Deletion requires explicit confirmation for ${req.target}`,
        scope: `delete:${req.canonicalPath ?? req.target}`,
        ruleKey,
        canApproveSession: false,
      };
    }

    // 8. Writes, shell execution, network, and system mutations ask by default.
    return {
      decision: "ask",
      reason: req.reason || `${req.operation} requires authorization`,
      scope: `${req.category}:${req.canonicalPath ?? req.target}`,
      ruleKey,
      canApproveSession: req.canApproveSession ?? true,
    };
  }
}
