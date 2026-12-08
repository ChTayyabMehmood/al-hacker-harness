import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type BoxRenderable,
  createCliRenderer,
  type InputRenderable,
  type KeyEvent,
  type ScrollBoxRenderable,
  type TextareaRenderable,
} from "@opentui/core";
import { createRoot, useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import type React from "react";
import { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentProfileId, ProviderProtocolConfig } from "../config/schema.ts";
import type { RuntimeEvent } from "../core/events/types.ts";
import type { HarnessRuntime } from "../core/runtime.ts";
import { getDefaultDataDir } from "../infrastructure/credentials/store.ts";
import { createLogger } from "../infrastructure/logging/logger.ts";
import { runSubprocess } from "../infrastructure/process/runner.ts";
import { callDaemon } from "../service/client.ts";
import type { LocalRequest } from "../service/protocol.ts";
import { ConversationView } from "./components/ConversationView.tsx";
import { StatusLine } from "./components/StatusLine.tsx";
import { WelcomeView } from "./components/WelcomeView.tsx";
import { readSystemClipboard, writeSystemClipboard } from "./input/clipboard.ts";
import {
  SLASH_COMMANDS,
  completeSlashCommands,
  fuzzyWorkspaceFiles,
  matchSlashCommand,
} from "./input/commands.ts";
import { OverlayHost, type OverlayKind } from "./overlays/OverlayHost.tsx";
import { buildConnectItems, filterModels } from "./overlays/provider-utils.ts";
import { applyRuntimeEvent, createInitialTuiState, type TuiState } from "./state/projection.ts";
import { getGlyphs } from "./theme/glyphs.ts";
import { type ColorMode, resolveSemanticTheme } from "./theme/tokens.ts";

export interface AppShellProps {
  runtime: HarnessRuntime;
  initialSessionId?: string;
  workspaceRoot: string;
  gitBranch?: string;
  unicode?: boolean;
  reducedMotion?: boolean;
  colorMode?: ColorMode;
  onExit?: () => void;
}

export class TuiErrorBoundary extends Component<
  { children: React.ReactNode; onError?: (err: Error) => void; onExit?: () => void },
  { error?: Error }
> {
  override state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    this.props.onError?.(error);
  }

  override render(): React.ReactNode {
    if (this.state.error) {
      return (
        <box style={{ flexDirection: "column", padding: 1 }}>
          <text style={{ fg: "#EF4444" }}>
            {`TUI render error recovered: ${this.state.error.message}`}
          </text>
          <text style={{ fg: "#9CA3AF" }}>Press Ctrl+C to exit cleanly.</text>
        </box>
      );
    }
    return this.props.children;
  }
}

export function AppShell({
  runtime,
  initialSessionId,
  workspaceRoot,
  gitBranch,
  unicode = true,
  reducedMotion = false,
  colorMode = "auto",
  onExit,
}: AppShellProps): React.ReactNode {
  const { width: termW, height: termH } = useTerminalDimensions();
  const width = Math.max(24, termW || 80);
  const height = Math.max(12, termH || 24);

  const theme = useMemo(
    () =>
      resolveSemanticTheme({
        colorMode,
        useDefaultBackground: runtime.config.ui.useDefaultBackground,
      }),
    [colorMode, runtime.config.ui.useDefaultBackground],
  );
  const glyphs = useMemo(() => getGlyphs(unicode), [unicode]);

  const initialSession = useMemo(() => {
    if (initialSessionId) {
      return runtime.resumeSession(initialSessionId);
    }
    return runtime.createSession({ workspaceRoot });
  }, [initialSessionId, runtime, workspaceRoot]);

  const [tuiState, setTuiState] = useState<TuiState>(() =>
    createInitialTuiState({
      sessionId: initialSession.id,
      sessionTitle: initialSession.title,
      workspaceRoot: initialSession.workspaceRoot,
      profile: initialSession.profile,
      mode: initialSession.mode,
      providerId: initialSession.providerId,
      modelId: initialSession.modelId,
      providerConfigured:
        initialSession.providerId === "mock" ||
        runtime.credentials.getStatus(initialSession.providerId).configured,
      outputReserveTokens: runtime.config.budgets.outputReserveTokens,
    }),
  );

  const [draft, setDraft] = useState("");
  const [inputHistory, setInputHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [overlay, setOverlay] = useState<OverlayKind>({ kind: "none" });
  const [expandedThinking, setExpandedThinking] = useState(false);
  const [expandedToolId, setExpandedToolId] = useState<string | undefined>(undefined);
  const [spinnerFrame, setSpinnerFrame] = useState(0);
  const [slashMatchesIdx, setSlashMatchesIdx] = useState(0);
  const [fileMatchesIdx, setFileMatchesIdx] = useState(0);
  const [stickyBottom, setStickyBottom] = useState(true);
  const [hasNewOutput, setHasNewOutput] = useState(false);

  const stickyBottomRef = useRef(stickyBottom);
  stickyBottomRef.current = stickyBottom;
  const stateRef = useRef(tuiState);
  stateRef.current = tuiState;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const renderer = useRenderer();
  const rootBoxRef = useRef<BoxRenderable | null>(null);
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const promptInputRef = useRef<TextareaRenderable | null>(null);
  const apiKeyInputRef = useRef<InputRenderable | null>(null);

  useEffect(() => {
    const box = rootBoxRef.current;
    if (!box) return;
    box.onMouseUp = () => {
      const selected = renderer?.getSelection?.()?.getSelectedText();
      if (selected && selected.length > 0) {
        writeSystemClipboard(selected, renderer);
      }
    };
    return () => {
      box.onMouseUp = undefined;
    };
  }, [renderer]);

  const syncPromptValue = useCallback((next: string) => {
    draftRef.current = next;
    setDraft(next);
    if (promptInputRef.current && promptInputRef.current.plainText !== next) {
      promptInputRef.current.setText(next);
      promptInputRef.current.gotoBufferEnd();
    }
  }, []);

  useEffect(() => {
    const unsub = runtime.subscribeToEvents((ev: RuntimeEvent) => {
      setTuiState((prev) => {
        if (ev.sessionId !== prev.sessionId) return prev;
        return applyRuntimeEvent(prev, ev);
      });
      if (
        !stickyBottomRef.current &&
        (ev.kind === "message.delta" || ev.kind === "tool.completed")
      ) {
        setHasNewOutput(true);
      }
    });
    return unsub;
  }, [runtime]);

  useEffect(() => {
    if (reducedMotion || tuiState.runState === "IDLE") return;
    const timer = setInterval(() => {
      setSpinnerFrame((f) => (f + 1) % glyphs.runningFrames.length);
    }, 100);
    return () => clearInterval(timer);
  }, [reducedMotion, tuiState.runState, glyphs.runningFrames.length]);

  const pushSystemMessage = useCallback(
    (text: string, tone: "info" | "warning" | "error" = "info") => {
      setTuiState((prev) => ({
        ...prev,
        entries: [
          ...prev.entries,
          { kind: "system", id: `sys_${Date.now()}_${Math.random()}`, text, tone },
        ],
      }));
    },
    [],
  );

  const buildConfiguredMap = useCallback(() => {
    const map: Record<string, { configured: boolean; source: string }> = {};
    for (const item of runtime.listProviderCatalog()) {
      const cred = runtime.credentials.getStatus(item.id, item.envVars);
      const isKeylessLocal = item.authMethod === "keyless" || item.isLocal;
      map[item.id] = {
        configured: cred.configured || Boolean(isKeylessLocal && item.supported),
        source: cred.configured ? cred.source : isKeylessLocal ? "local" : "none",
      };
    }
    return map;
  }, [runtime]);

  const configuredProviders = useMemo(
    () => (overlay.kind === "none" ? {} : buildConfiguredMap()),
    [buildConfiguredMap, overlay.kind],
  );

  const applyModelSelection = useCallback(
    (
      providerId: string,
      modelId: string,
      modelInfo?: { contextWindowTokens: number | null; capabilities: { toolCalling: boolean } },
    ) => {
      const prev = stateRef.current;
      if (prev.runState !== "IDLE") {
        pushSystemMessage("Cannot switch models while a run is active.", "warning");
        return;
      }
      const prevProvider = prev.providerId;
      runtime.saveDefaultProviderConfig(providerId, modelId);
      const updated = runtime.updateSessionDefaults(prev.sessionId, {
        providerId,
        modelId,
      });
      const entry = runtime.listProviderCatalog().find((p) => p.id === providerId);
      const cred = runtime.credentials.getStatus(providerId, entry?.envVars);
      const configured =
        providerId === "mock" || entry?.authMethod === "keyless" || cred.configured;

      setTuiState((p) => ({
        ...p,
        providerId: updated.providerId,
        modelId: updated.modelId,
        providerConfigured: configured,
        usage: {
          ...p.usage,
          contextWindowTokens: modelInfo?.contextWindowTokens ?? null,
        },
      }));

      const notes: string[] = [`Active model: ${providerId}/${modelId}.`];
      if (prevProvider !== providerId) {
        notes.push("Cross-provider switch: foreign reasoning blocks will be stripped cleanly.");
      }
      if (modelInfo && !modelInfo.capabilities.toolCalling) {
        notes.push("Warning: model does not advertise native tool calling.");
      }
      pushSystemMessage(
        notes.join(" "),
        modelInfo && !modelInfo.capabilities.toolCalling ? "warning" : "info",
      );
    },
    [pushSystemMessage, runtime],
  );

  const switchSessionProfileMode = useCallback(
    (patch: { profile?: AgentProfileId; mode?: "plan" | "build" }) => {
      const cur = stateRef.current;
      if (cur.runState !== "IDLE") {
        pushSystemMessage(
          "Cannot change profile or mode while a run is active. Esc to cancel first.",
          "warning",
        );
        return false;
      }
      const updated = runtime.updateSessionDefaults(cur.sessionId, patch);
      setTuiState((p) => ({ ...p, profile: updated.profile, mode: updated.mode }));
      const modeLabel =
        updated.profile === "coding"
          ? `Coding · ${updated.mode}`
          : updated.profile === "unified"
            ? `ALHACKER · ${updated.mode}`
            : "Personal";
      pushSystemMessage(`Switched active session to ${modeLabel}.`);
      return true;
    },
    [pushSystemMessage, runtime],
  );

  const serviceProject = useRef<string | undefined>(undefined);
  const openOverlayForCommand = useCallback(
    async (cmd: string, args = "") => {
      const s = stateRef.current;
      switch (cmd) {
        case "/connect":
          setOverlay({ kind: "connect_provider", query: "", selectedIdx: 0 });
          return;
        case "/providers": {
          const statuses: Record<string, { configured: boolean; label: string; state?: string }> =
            {};
          for (const entry of runtime.listProviderCatalog()) {
            const cred = runtime.credentials.getStatus(entry.id, entry.envVars);
            statuses[entry.id] = {
              configured: cred.configured || entry.authMethod === "keyless",
              label: cred.configured ? `key (${cred.source})` : entry.isLocal ? "local" : "not set",
            };
          }
          setOverlay({ kind: "providers", query: "", selectedIdx: 0, statuses });
          return;
        }
        case "/disconnect": {
          const items: Array<{
            id: string;
            displayName: string;
            source: string;
            isCustom: boolean;
          }> = [];
          for (const entry of runtime.listProviderCatalog()) {
            const cred = runtime.credentials.getStatus(entry.id, entry.envVars);
            const isCustom = entry.id in runtime.config.providers;
            if (cred.source === "file" || isCustom) {
              items.push({
                id: entry.id,
                displayName: entry.displayName,
                source: cred.source === "file" ? "credentials.json" : "config",
                isCustom,
              });
            }
          }
          setOverlay({ kind: "disconnect_provider", selectedIdx: 0, items });
          return;
        }
        case "/models": {
          const models = await runtime.listModels();
          const recentKeys = runtime.config.provider.recentModels.map(
            (r) => `${r.providerId}/${r.modelId}`,
          );
          setOverlay({ kind: "models", models, query: "", recentKeys, selectedIdx: 0 });
          return;
        }
        case "/agents":
          setOverlay({
            kind: "agents",
            selectedIdx: s.profile === "unified" ? 0 : s.profile === "coding" ? 1 : 2,
          });
          return;
        case "/unified":
          switchSessionProfileMode({ profile: "unified" });
          return;
        case "/coding":
          switchSessionProfileMode({ profile: "coding", mode: s.mode });
          return;
        case "/personal":
          switchSessionProfileMode({ profile: "personal" });
          return;
        case "/plan":
          switchSessionProfileMode({
            profile: s.profile === "personal" ? "coding" : s.profile,
            mode: "plan",
          });
          return;
        case "/build":
          switchSessionProfileMode({
            profile: s.profile === "personal" ? "coding" : s.profile,
            mode: "build",
          });
          return;
        case "/new": {
          if (s.runState !== "IDLE") {
            pushSystemMessage("Cancel the active run before starting a new session.", "warning");
            return;
          }
          const created = runtime.createSession({
            workspaceRoot: s.workspaceRoot,
            profile: s.profile,
            mode: s.mode,
            providerId: s.providerId,
            modelId: s.modelId,
          });
          setTuiState(
            createInitialTuiState({
              sessionId: created.id,
              sessionTitle: created.title,
              workspaceRoot: created.workspaceRoot,
              profile: created.profile,
              mode: created.mode,
              providerId: created.providerId,
              modelId: created.modelId,
              providerConfigured: s.providerConfigured,
              outputReserveTokens: runtime.config.budgets.outputReserveTokens,
            }),
          );
          return;
        }
        case "/sessions":
          setOverlay({
            kind: "sessions",
            sessions: runtime.listSessions(),
            query: "",
            selectedIdx: 0,
          });
          return;
        case "/undo": {
          if (s.runState !== "IDLE") {
            pushSystemMessage("Cancel the active run before undoing turn changes.", "warning");
            return;
          }
          const force = args.trim().includes("--force") || args.trim() === "force";
          try {
            const res = runtime.undoTurn(s.sessionId, { force });
            pushSystemMessage(
              `Reverted checkpoint ${res.checkpointId}: restored [${res.restoredFiles.join(", ") || "none"}], deleted [${res.deletedFiles.join(", ") || "none"}].`,
            );
          } catch (err) {
            pushSystemMessage(err instanceof Error ? err.message : String(err), "warning");
          }
          return;
        }
        case "/fork": {
          if (s.runState !== "IDLE") {
            pushSystemMessage("Wait for the active run to finish before forking.", "warning");
            return;
          }
          try {
            const customTitle = args.trim() || undefined;
            const forked = runtime.forkSession(s.sessionId, { title: customTitle });
            setTuiState(
              createInitialTuiState({
                sessionId: forked.id,
                sessionTitle: forked.title,
                workspaceRoot: forked.workspaceRoot,
                profile: forked.profile,
                mode: forked.mode,
                providerId: forked.providerId,
                modelId: forked.modelId,
                providerConfigured: s.providerConfigured,
                outputReserveTokens: runtime.config.budgets.outputReserveTokens,
              }),
            );
            pushSystemMessage(`Forked conversation into session ${forked.id} ("${forked.title}").`);
          } catch (err) {
            pushSystemMessage(err instanceof Error ? err.message : String(err), "error");
          }
          return;
        }
        case "/automations": {
          const [action, automationId] = args.trim().split(/\s+/);
          try {
            const create = action === "create";
            const input = create
              ? {
                  natural: {
                    request: args.trim().slice(6).trim(),
                    project: serviceProject.current,
                  },
                }
              : {
                  action: action || "list",
                  automationId,
                  markRead: action === "notifications" && automationId === "read",
                };
            const result = await callDaemon({
              action: "tool",
              name: create ? "automation_create" : "automation_manage",
              input,
            });
            pushSystemMessage(JSON.stringify(result, null, 2));
          } catch (error) {
            pushSystemMessage(error instanceof Error ? error.message : String(error), "error");
          }
          return;
        }
        case "/tasks":
        case "/projects":
        case "/approvals":
        case "/daemon": {
          const [action, item, ...remaining] = args.trim().split(/\s+/);
          if (
            cmd === "/tasks" &&
            (action === "delegated" ||
              (!action && !(await callDaemon({ action: "status" }).catch(() => undefined))))
          ) {
            setOverlay({
              kind: "tasks",
              tasks: runtime.listDelegatedTasks(s.sessionId),
              selectedIdx: 0,
            });
            return;
          }
          try {
            let request: LocalRequest;
            if (cmd === "/daemon") request = { action: "status" };
            else if (cmd === "/projects") {
              request =
                action === "add" && item
                  ? {
                      action: "add_project",
                      project: { id: item, name: item, path: remaining.join(" ") },
                    }
                  : action === "select"
                    ? { action: "tool", name: "select_project", input: { project: item } }
                    : { action: "tool", name: "list_projects", input: {} };
            } else if (cmd === "/approvals") {
              request =
                (action === "allow" || action === "deny") && item
                  ? { action: "decide", approvalId: item, allow: action === "allow" }
                  : { action: "approvals" };
            } else if (action === "submit") {
              request = {
                action: "tool",
                name: "submit_task",
                input: {
                  objective: [item, ...remaining].join(" "),
                  project: serviceProject.current,
                },
              };
            } else if (action === "continue") {
              request = {
                action: "tool",
                name: "continue_task",
                input: { taskId: item, objective: remaining.join(" ") },
              };
            } else if (action === "status" || action === "result" || action === "cancel") {
              const name = {
                status: "get_task_status",
                result: "get_task_result",
                cancel: "cancel_task",
              }[action] as "get_task_status" | "get_task_result" | "cancel_task";
              request = { action: "tool", name, input: { taskId: item }, asClient: remaining[0] };
            } else {
              request = { action: "tool", name: "list_tasks", input: {}, asClient: item };
            }
            const result = await callDaemon(request);
            if (cmd === "/projects" && action === "select" && typeof result.project === "string")
              serviceProject.current = result.project;
            pushSystemMessage(JSON.stringify(result, null, 2));
          } catch (error) {
            pushSystemMessage(error instanceof Error ? error.message : String(error), "error");
          }
          return;
        }
        case "/skills":
          setOverlay({
            kind: "skills",
            skills: runtime.listSkills(s.sessionId, s.profile),
            selectedIdx: 0,
          });
          return;
        case "/commands": {
          const customCmds = runtime.listCustomCommands(s.workspaceRoot);
          if (customCmds.length === 0) {
            pushSystemMessage(
              "No custom commands found in .alhacker/commands/*.md or ~/.alhacker/commands/*.md.",
            );
          } else {
            const summary = customCmds
              .map((c) => `/${c.name} (${c.source}): ${c.description}`)
              .join("\n");
            pushSystemMessage(`Custom Markdown commands:\n${summary}`);
          }
          return;
        }
        case "/tools":
          setOverlay({ kind: "tools", tools: runtime.listTools(s.profile), selectedIdx: 0 });
          return;
        case "/mcp":
          if (args.trim() === "status") {
            const status = await callDaemon({ action: "status" }).catch(() => ({ running: false }));
            pushSystemMessage(JSON.stringify(status, null, 2));
            return;
          }
          setOverlay({
            kind: "mcp",
            servers: runtime.mcp.listServers(),
            selectedIdx: 0,
          });
          return;
        case "/context":
          setOverlay({
            kind: "context",
            inspection: runtime.inspectContext(s.sessionId, s.usage.contextWindowTokens),
          });
          return;
        case "/compact": {
          const res = await runtime.compactSession(s.sessionId);
          pushSystemMessage(
            res.compacted
              ? `Compacted ${res.summarizedCount} messages (${res.beforeTokens} -> ${res.afterTokens} est. tokens).`
              : (res.reason ?? "Nothing to compact."),
          );
          return;
        }
        case "/memory":
          setOverlay({
            kind: "memory",
            memories: runtime.listMemories({ workspaceRoot: s.workspaceRoot }),
            selectedIdx: 0,
          });
          return;
        case "/permissions":
          setOverlay({
            kind: "permissions",
            rules: runtime.listPermissions(s.sessionId),
            selectedIdx: 0,
          });
          return;
        case "/stats":
          setOverlay({ kind: "stats" });
          return;
        case "/doctor":
          setOverlay({
            kind: "doctor",
            report: {
              ...runtime.getDiagnostics(),
              ripgrep: Boolean(Bun.which("rg")),
              git: Boolean(Bun.which("git")),
            },
          });
          return;
        case "/help":
          setOverlay({ kind: "help" });
          return;
        case "/exit":
          onExit?.();
          return;
      }
    },
    [onExit, pushSystemMessage, runtime, switchSessionProfileMode],
  );

  const verifyConnectCredentials = useCallback(
    (providerId: string, rawKey: string) => {
      const cleaned = rawKey.replace(/[\r\n]/g, "").trim();
      if (cleaned.length > 0) {
        runtime.credentials.setApiKey(providerId, cleaned);
      }
      setOverlay((curr) =>
        curr.kind === "connect_credentials"
          ? {
              ...curr,
              apiKeyInput: cleaned,
              testing: true,
              statusMessage: undefined,
              verificationStatus: undefined,
            }
          : curr,
      );
      const prov = runtime.providers.get(providerId);
      void prov.validateConnection().then((res) => {
        setOverlay((curr) =>
          curr.kind === "connect_credentials"
            ? {
                ...curr,
                testing: false,
                verificationStatus: res.status,
                statusMessage: res.ok ? `✓ ${res.message}` : `✗ ${res.message}`,
                models: res.models ?? [],
                selectedModelIdx: 0,
              }
            : curr,
        );
      });
    },
    [runtime],
  );

  const submitPrompt = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      setInputHistory((prev) => [text, ...prev.slice(0, 49)]);
      setHistoryCursor(-1);

      let promptToSubmit = text;
      if (text.startsWith("/")) {
        const matched = matchSlashCommand(text);
        if (matched.command) {
          syncPromptValue("");
          setSlashMatchesIdx(0);
          await openOverlayForCommand(matched.command, matched.args);
          return;
        }
        // Check custom Markdown commands (.alhacker/commands/*.md) before built-in prefix fallback.
        const spaceIdx = text.indexOf(" ");
        const cmdToken = spaceIdx === -1 ? text.slice(1) : text.slice(1, spaceIdx);
        const cmdArgs = spaceIdx === -1 ? "" : text.slice(spaceIdx + 1).trim();
        const customCmd = runtime.resolveCustomCommand(
          cmdToken,
          cmdArgs,
          stateRef.current.workspaceRoot,
        );
        if (customCmd) {
          promptToSubmit = customCmd.expandedPrompt;
        } else {
          // If user typed a slash prefix (e.g. "/doct") and pressed Enter, run the selected/unique completion.
          if (!text.includes(" ")) {
            const candidates = completeSlashCommands(text);
            const chosen = candidates[slashMatchesIdx] ?? candidates[0];
            if (chosen) {
              syncPromptValue("");
              setSlashMatchesIdx(0);
              await openOverlayForCommand(chosen.command);
              return;
            }
          }
          pushSystemMessage(
            `Unknown command "${text.split(" ")[0]}". Type /help for commands.`,
            "warning",
          );
          syncPromptValue("");
          return;
        }
      }

      const cur = stateRef.current;
      if (cur.runState !== "IDLE") {
        pushSystemMessage("A task is already running. Press Esc to cancel it first.", "warning");
        return;
      }
      if (!cur.providerConfigured) {
        pushSystemMessage("No provider API key configured. Run /connect first.", "warning");
        return;
      }

      syncPromptValue("");
      // Launch task using interactive deferred approval handler bound to this run.
      void runtime
        .submitTask({
          sessionId: cur.sessionId,
          prompt: promptToSubmit,
          approvalHandler: (record, signal) => {
            const activeRunId = stateRef.current.runId ?? record.runId;
            return runtime.createDeferredApprovalHandler(cur.sessionId, activeRunId)(
              record,
              signal,
            );
          },
        })
        .catch((err: unknown) => {
          pushSystemMessage(
            `Could not start the run: ${err instanceof Error ? err.message : String(err)}`,
            "error",
          );
        });
    },
    [openOverlayForCommand, pushSystemMessage, runtime, slashMatchesIdx, syncPromptValue],
  );

  const activeSlashMatches = useMemo(
    () => (draft.startsWith("/") && !draft.includes(" ") ? completeSlashCommands(draft) : []),
    [draft],
  );

  const atMatch = useMemo(() => {
    const m = /(?:^|\s)@([^\s]*)$/.exec(draft);
    if (!m) return undefined;
    return { query: m[1] ?? "", files: fuzzyWorkspaceFiles(tuiState.workspaceRoot, m[1] ?? "", 6) };
  }, [draft, tuiState.workspaceRoot]);

  useKeyboard((key: KeyEvent) => {
    // 1. Ctrl+C always exits cleanly.
    if (key.ctrl && key.name === "c") {
      if (stateRef.current.runId) {
        runtime.cancelTask(stateRef.current.runId);
      }
      onExit?.();
      return;
    }

    // 2. Overlay focus takes precedence over main view; Esc closes overlay BEFORE cancelling main run.
    if (overlay.kind !== "none") {
      if (key.name === "escape") {
        setOverlay({ kind: "none" });
        return;
      }
      if (overlay.kind === "connect_provider") {
        const items = buildConnectItems(runtime.listProviderCatalog(), overlay.query ?? "");
        if (key.name === "up") {
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        } else if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, items.length - 1), overlay.selectedIdx + 1),
          });
        } else if (key.name === "backspace") {
          setOverlay({
            ...overlay,
            query: (overlay.query ?? "").slice(0, -1),
            selectedIdx: 0,
          });
        } else if (key.name === "return" || key.name === "enter") {
          const item = items[overlay.selectedIdx];
          if (item?.kind === "custom_wizard") {
            setOverlay({
              kind: "connect_custom",
              activeField: 0,
              testing: false,
              draft: {
                id: "",
                displayName: "",
                baseUrl: "",
                protocol: "openai-compatible",
                authType: "api-key",
                apiKey: "",
                modelsCsv: "",
              },
            });
          } else if (item?.supported) {
            setOverlay({
              kind: "connect_credentials",
              providerId: item.id,
              apiKeyInput: "",
              testing: false,
              models: [],
              selectedModelIdx: 0,
            });
          }
        } else if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setOverlay({
            ...overlay,
            query: (overlay.query ?? "") + key.sequence,
            selectedIdx: 0,
          });
        }
        return;
      }
      if (overlay.kind === "connect_credentials") {
        if (key.ctrl && key.name === "v" && !overlay.testing && overlay.models.length === 0) {
          const pasted = readSystemClipboard()
            .replace(/[\r\n]/g, "")
            .trim();
          if (pasted.length > 0) {
            if (apiKeyInputRef.current) {
              apiKeyInputRef.current.insertText(pasted);
            } else {
              setOverlay((curr) =>
                curr.kind === "connect_credentials"
                  ? { ...curr, apiKeyInput: curr.apiKeyInput + pasted }
                  : curr,
              );
            }
          }
          return;
        }
        if (key.name === "up" && overlay.models.length > 0) {
          setOverlay({ ...overlay, selectedModelIdx: Math.max(0, overlay.selectedModelIdx - 1) });
        } else if (key.name === "down" && overlay.models.length > 0) {
          setOverlay({
            ...overlay,
            selectedModelIdx: Math.min(overlay.models.length - 1, overlay.selectedModelIdx + 1),
          });
        } else if (key.name === "t" && overlay.models.length > 0 && !overlay.testing) {
          const chosen = overlay.models[overlay.selectedModelIdx];
          const prov = runtime.providers.get(overlay.providerId);
          if (chosen && prov.verifyInference) {
            setOverlay({
              ...overlay,
              testing: true,
              statusMessage: "Running 1-token inference probe…",
            });
            void prov.verifyInference(chosen.id).then((res) => {
              setOverlay((curr) =>
                curr.kind === "connect_credentials"
                  ? {
                      ...curr,
                      testing: false,
                      verificationStatus: res.status,
                      statusMessage: res.ok ? `✓ ${res.message}` : `✗ ${res.message}`,
                    }
                  : curr,
              );
            });
          }
        } else if ((key.name === "return" || key.name === "enter") && overlay.models.length > 0) {
          const chosen = overlay.models[overlay.selectedModelIdx];
          if (chosen) {
            setOverlay({ kind: "none" });
            applyModelSelection(overlay.providerId, chosen.id, chosen);
          }
        }
        return;
      }
      if (overlay.kind === "connect_custom") {
        const protocols: ProviderProtocolConfig[] = [
          "openai-compatible",
          "openai-responses",
          "anthropic-messages",
          "gemini",
        ];
        const totalFields = 7;
        const fieldKeys = [
          "id",
          "displayName",
          "baseUrl",
          "protocol",
          "authType",
          "apiKey",
          "modelsCsv",
        ] as const;

        if (key.name === "tab" || key.name === "down") {
          setOverlay({
            ...overlay,
            activeField: (overlay.activeField + 1) % totalFields,
          });
          return;
        }
        if (key.name === "up") {
          setOverlay({
            ...overlay,
            activeField: (overlay.activeField - 1 + totalFields) % totalFields,
          });
          return;
        }
        if (
          (key.name === "left" || key.name === "right" || key.name === "space") &&
          overlay.activeField === 3
        ) {
          const curIdx = protocols.indexOf(overlay.draft.protocol);
          const nextProto =
            protocols[
              (curIdx + (key.name === "left" ? -1 + protocols.length : 1)) % protocols.length
            ] ?? "openai-compatible";
          setOverlay({
            ...overlay,
            draft: { ...overlay.draft, protocol: nextProto },
          });
          return;
        }
        if (
          (key.name === "left" || key.name === "right" || key.name === "space") &&
          overlay.activeField === 4
        ) {
          setOverlay({
            ...overlay,
            draft: {
              ...overlay.draft,
              authType: overlay.draft.authType === "api-key" ? "keyless" : "api-key",
            },
          });
          return;
        }
        if (key.name === "return" || key.name === "enter") {
          const idSlug = overlay.draft.id
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, "-");
          const baseUrl = overlay.draft.baseUrl.trim();
          const displayName = overlay.draft.displayName.trim() || idSlug;
          if (!idSlug || !baseUrl) {
            setOverlay({
              ...overlay,
              statusMessage: "Provider ID and Base URL are required.",
            });
            return;
          }
          const manualModels = overlay.draft.modelsCsv
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .map((id) => ({ id }));
          try {
            setOverlay({ ...overlay, testing: true, statusMessage: undefined });
            const prov = runtime.saveAndRegisterCustomProvider(
              idSlug,
              {
                displayName,
                protocol: overlay.draft.protocol,
                baseUrl,
                authType: overlay.draft.authType,
                headers: {},
                allowInsecureHttp: baseUrl.startsWith("http://"),
                models: manualModels,
                enabled: true,
              },
              overlay.draft.apiKey.trim() || undefined,
            );
            void prov.validateConnection().then((res) => {
              const models =
                res.models && res.models.length > 0
                  ? res.models
                  : manualModels.map((m) => ({
                      id: m.id,
                      providerId: idSlug,
                      displayName: m.id,
                      contextWindowTokens: null,
                      maxOutputTokens: null,
                      capabilities: {
                        streaming: true,
                        toolCalling: true,
                        reasoning: false,
                        promptCaching: false,
                      },
                      pricingStatus: "unknown" as const,
                    }));
              if (models.length > 0) {
                setOverlay({
                  kind: "connect_credentials",
                  providerId: idSlug,
                  apiKeyInput: "",
                  testing: false,
                  verificationStatus: res.status,
                  statusMessage: res.ok
                    ? `✓ ${res.message}`
                    : `Saved custom endpoint (${res.message})`,
                  models,
                  selectedModelIdx: 0,
                });
              } else {
                setOverlay({ kind: "none" });
                pushSystemMessage(`Saved custom provider ${idSlug} (${res.message}).`);
              }
            });
          } catch (err) {
            setOverlay({
              ...overlay,
              testing: false,
              statusMessage: err instanceof Error ? err.message : String(err),
            });
          }
          return;
        }
        const activeKey = fieldKeys[overlay.activeField];
        if (activeKey && activeKey !== "protocol" && activeKey !== "authType") {
          if (key.ctrl && key.name === "v") {
            const pasted = readSystemClipboard()
              .replace(/[\r\n]/g, "")
              .trim();
            if (pasted.length > 0) {
              const currVal = overlay.draft[activeKey];
              setOverlay({
                ...overlay,
                draft: { ...overlay.draft, [activeKey]: currVal + pasted },
              });
            }
          } else if (key.name === "backspace") {
            const currVal = overlay.draft[activeKey];
            setOverlay({
              ...overlay,
              draft: { ...overlay.draft, [activeKey]: currVal.slice(0, -1) },
            });
          } else if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
            const currVal = overlay.draft[activeKey];
            setOverlay({
              ...overlay,
              draft: { ...overlay.draft, [activeKey]: currVal + key.sequence },
            });
          }
        }
        return;
      }
      if (overlay.kind === "providers") {
        const q = overlay.query.trim().toLowerCase();
        const catalog = runtime.listProviderCatalog();
        const filtered = q
          ? catalog.filter(
              (p) =>
                p.id.toLowerCase().includes(q) ||
                p.displayName.toLowerCase().includes(q) ||
                (p.category ?? "").toLowerCase().includes(q),
            )
          : catalog;
        if (key.name === "up") {
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        } else if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, filtered.length - 1), overlay.selectedIdx + 1),
          });
        } else if (key.name === "backspace") {
          setOverlay({ ...overlay, query: overlay.query.slice(0, -1), selectedIdx: 0 });
        } else if (key.name === "v") {
          const item = filtered[overlay.selectedIdx];
          if (item?.supported) {
            setOverlay({ ...overlay, message: `Verifying ${item.displayName}…` });
            void runtime.verifyProviderConnection(item.id).then((res) => {
              setOverlay((curr) =>
                curr.kind === "providers"
                  ? {
                      ...curr,
                      statuses: {
                        ...curr.statuses,
                        [item.id]: {
                          configured: res.ok,
                          label: res.status ?? (res.ok ? "ok" : "error"),
                          state: res.ok ? `✓ ${res.status}` : `✗ ${res.status ?? "error"}`,
                        },
                      },
                      message: `${item.displayName}: ${res.message}`,
                    }
                  : curr,
              );
            });
          }
        } else if (key.name === "d") {
          const item = filtered[overlay.selectedIdx];
          if (item) {
            const res = runtime.disconnectProvider(item.id);
            setOverlay({
              ...overlay,
              statuses: {
                ...overlay.statuses,
                [item.id]: {
                  configured: res.envStillActive,
                  label: res.envStillActive ? "env active" : "removed",
                  state: res.envStillActive ? "env active" : "disconnected",
                },
              },
              message:
                res.removedKey || res.removedCustomConfig
                  ? `Disconnected ${item.displayName}${res.envStillActive ? " (env var still active)" : ""}.`
                  : `No stored credentials for ${item.displayName}.`,
            });
          }
        } else if (key.name === "return" || key.name === "enter") {
          const item = filtered[overlay.selectedIdx];
          if (item?.supported) {
            setOverlay({
              kind: "connect_credentials",
              providerId: item.id,
              apiKeyInput: "",
              testing: false,
              models: [],
              selectedModelIdx: 0,
            });
          }
        } else if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setOverlay({ ...overlay, query: overlay.query + key.sequence, selectedIdx: 0 });
        }
        return;
      }
      if (overlay.kind === "disconnect_provider") {
        if (key.name === "up") {
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        } else if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, overlay.items.length - 1), overlay.selectedIdx + 1),
          });
        } else if (key.name === "return" || key.name === "enter") {
          const target = overlay.items[overlay.selectedIdx];
          if (target) {
            const res = runtime.disconnectProvider(target.id);
            const remaining = overlay.items.filter((i) => i.id !== target.id);
            setOverlay({
              ...overlay,
              items: remaining,
              selectedIdx: Math.min(overlay.selectedIdx, Math.max(0, remaining.length - 1)),
              message: res.envStillActive
                ? `Removed stored key for ${target.displayName} (env var remains set).`
                : `Disconnected ${target.displayName}.`,
            });
          }
        }
        return;
      }
      if (overlay.kind === "agents") {
        const profiles = ["unified", "coding", "personal"] as const;
        if (key.name === "up")
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        else if (key.name === "down")
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(profiles.length - 1, overlay.selectedIdx + 1),
          });
        else if (key.name === "return" || key.name === "enter") {
          const nextProfile: AgentProfileId = profiles[overlay.selectedIdx] ?? "unified";
          switchSessionProfileMode({ profile: nextProfile });
          setOverlay({ kind: "none" });
        }
        return;
      }
      if (overlay.kind === "models") {
        const filtered = filterModels(
          overlay.models,
          overlay.query ?? "",
          overlay.recentKeys ?? [],
        );
        if (key.name === "up") {
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        } else if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, filtered.length - 1), overlay.selectedIdx + 1),
          });
        } else if (key.name === "backspace") {
          setOverlay({
            ...overlay,
            query: (overlay.query ?? "").slice(0, -1),
            selectedIdx: 0,
          });
        } else if (key.name === "return" || key.name === "enter") {
          const m = filtered[overlay.selectedIdx];
          setOverlay({ kind: "none" });
          if (m) {
            applyModelSelection(m.providerId, m.id, m);
          } else if (overlay.query?.trim()) {
            applyModelSelection(stateRef.current.providerId, overlay.query.trim());
          }
        } else if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setOverlay({
            ...overlay,
            query: (overlay.query ?? "") + key.sequence,
            selectedIdx: 0,
          });
        }
        return;
      }
      if (overlay.kind === "sessions") {
        if (key.name === "up") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.max(0, overlay.selectedIdx - 1),
            confirmDeleteId: undefined,
          });
        } else if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(
              Math.max(0, overlay.sessions.length - 1),
              overlay.selectedIdx + 1,
            ),
            confirmDeleteId: undefined,
          });
        } else if (key.shift && key.name === "d") {
          const target = overlay.sessions[overlay.selectedIdx];
          if (!target) return;
          if (overlay.confirmDeleteId === target.id) {
            runtime.deleteSession(target.id);
            const refreshed = runtime.listSessions(overlay.query);
            setOverlay({
              ...overlay,
              sessions: refreshed,
              selectedIdx: 0,
              confirmDeleteId: undefined,
            });
          } else {
            setOverlay({ ...overlay, confirmDeleteId: target.id });
          }
        } else if (key.name === "backspace") {
          const q = overlay.query.slice(0, -1);
          setOverlay({ ...overlay, query: q, sessions: runtime.listSessions(q), selectedIdx: 0 });
        } else if (key.name === "return" || key.name === "enter") {
          const target = overlay.sessions[overlay.selectedIdx];
          if (target) {
            setTuiState(
              createInitialTuiState({
                sessionId: target.id,
                sessionTitle: target.title,
                workspaceRoot: target.workspaceRoot,
                profile: target.profile,
                mode: target.mode,
                providerId: target.providerId,
                modelId: target.modelId,
                providerConfigured:
                  target.providerId === "mock" ||
                  runtime.credentials.getStatus(target.providerId).configured,
              }),
            );
            setOverlay({ kind: "none" });
            pushSystemMessage(`Resumed session "${target.title}".`);
          }
        } else if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          const q = overlay.query + key.sequence;
          setOverlay({ ...overlay, query: q, sessions: runtime.listSessions(q), selectedIdx: 0 });
        }
        return;
      }
      if (overlay.kind === "skills") {
        if (key.name === "up") {
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        } else if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, overlay.skills.length - 1), overlay.selectedIdx + 1),
          });
        } else if (key.name === "return" || key.name === "enter") {
          const sk = overlay.skills[overlay.selectedIdx];
          if (sk) setOverlay({ ...overlay, inspectedId: sk.id });
        } else if (key.name === "space") {
          const sk = overlay.skills[overlay.selectedIdx];
          if (sk) {
            runtime.skills.setEnabled(sk.id, sk.status === "disabled");
            setOverlay({
              ...overlay,
              skills: runtime.listSkills(stateRef.current.sessionId, stateRef.current.profile),
            });
          }
        }
        return;
      }
      if (overlay.kind === "diff" || overlay.kind === "tool_detail") {
        if (key.name === "up") {
          setOverlay({ ...overlay, scrollOffset: Math.max(0, overlay.scrollOffset - 1) });
        } else if (key.name === "down") {
          setOverlay({ ...overlay, scrollOffset: overlay.scrollOffset + 1 });
        }
        return;
      }
      if (overlay.kind === "permissions") {
        if (key.name === "up")
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        else if (key.name === "down")
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, overlay.rules.length - 1), overlay.selectedIdx + 1),
          });
        else if (key.name === "backspace") {
          const rule = overlay.rules[overlay.selectedIdx];
          if (rule) {
            runtime.permissions.revokeSessionRule(rule.ruleKey);
            setOverlay({
              ...overlay,
              rules: runtime.listPermissions(stateRef.current.sessionId),
              selectedIdx: 0,
            });
          }
        }
        return;
      }
      if (overlay.kind === "memory") {
        if (key.name === "up")
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        else if (key.name === "down")
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(
              Math.max(0, overlay.memories.length - 1),
              overlay.selectedIdx + 1,
            ),
          });
        else if (key.name === "backspace") {
          const mem = overlay.memories[overlay.selectedIdx];
          if (mem) {
            runtime.memory.delete(mem.id);
            setOverlay({
              ...overlay,
              memories: runtime.listMemories({ workspaceRoot: stateRef.current.workspaceRoot }),
              selectedIdx: 0,
            });
          }
        }
        return;
      }
      if (overlay.kind === "tasks") {
        if (key.name === "up") {
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        } else if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, overlay.tasks.length - 1), overlay.selectedIdx + 1),
          });
        }
        return;
      }
      if (overlay.kind === "mcp") {
        if (key.name === "up") {
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
          return;
        }
        if (key.name === "down") {
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, overlay.servers.length - 1), overlay.selectedIdx + 1),
          });
          return;
        }
        const selected = overlay.servers[overlay.selectedIdx];
        if (!selected) return;

        if (key.name === "return" || key.name === "enter" || key.name === "c") {
          setOverlay({ ...overlay, message: `Connecting ${selected.name}…` });
          void runtime
            .connectMcpServer(selected.name)
            .then((tools) => {
              setOverlay((curr) =>
                curr.kind === "mcp"
                  ? {
                      ...curr,
                      servers: runtime.mcp.listServers(),
                      message: `Connected ${selected.name} (${tools.length} tool(s)).`,
                    }
                  : curr,
              );
            })
            .catch((err) => {
              setOverlay((curr) =>
                curr.kind === "mcp"
                  ? {
                      ...curr,
                      servers: runtime.mcp.listServers(),
                      message: err instanceof Error ? err.message : String(err),
                    }
                  : curr,
              );
            });
          return;
        }
        if (key.name === "d") {
          void runtime.disconnectMcpServer(selected.name).then((ok) => {
            setOverlay((curr) =>
              curr.kind === "mcp"
                ? {
                    ...curr,
                    servers: runtime.mcp.listServers(),
                    message: ok
                      ? `Disconnected ${selected.name}.`
                      : `${selected.name} not connected.`,
                  }
                : curr,
            );
          });
          return;
        }
        if (key.name === "r") {
          void runtime
            .refreshMcpServer(selected.name)
            .then((tools) => {
              setOverlay((curr) =>
                curr.kind === "mcp"
                  ? {
                      ...curr,
                      servers: runtime.mcp.listServers(),
                      message: `Refreshed ${selected.name} (${tools.length} tool(s)).`,
                    }
                  : curr,
              );
            })
            .catch((err) => {
              setOverlay((curr) =>
                curr.kind === "mcp"
                  ? {
                      ...curr,
                      servers: runtime.mcp.listServers(),
                      message: err instanceof Error ? err.message : String(err),
                    }
                  : curr,
              );
            });
          return;
        }
        if (key.name === "e") {
          const toggle = async () => {
            if (selected.enabled) {
              await runtime.mcp.disableServer(selected.name, runtime.tools);
            } else {
              runtime.mcp.enableServer(selected.name);
            }
            setOverlay((curr) =>
              curr.kind === "mcp"
                ? {
                    ...curr,
                    servers: runtime.mcp.listServers(),
                    message: `${selected.enabled ? "Disabled" : "Enabled"} ${selected.name}.`,
                  }
                : curr,
            );
          };
          void toggle();
          return;
        }
        return;
      }
      if (overlay.kind === "palette") {
        const matches = SLASH_COMMANDS.filter((c) =>
          c.command.includes(overlay.query.toLowerCase()),
        );
        if (key.name === "up")
          setOverlay({ ...overlay, selectedIdx: Math.max(0, overlay.selectedIdx - 1) });
        else if (key.name === "down")
          setOverlay({
            ...overlay,
            selectedIdx: Math.min(Math.max(0, matches.length - 1), overlay.selectedIdx + 1),
          });
        else if (key.name === "backspace")
          setOverlay({ ...overlay, query: overlay.query.slice(0, -1), selectedIdx: 0 });
        else if (key.name === "return" || key.name === "enter") {
          const chosen = matches[overlay.selectedIdx];
          setOverlay({ kind: "none" });
          if (chosen) void openOverlayForCommand(chosen.command);
        } else if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setOverlay({ ...overlay, query: overlay.query + key.sequence, selectedIdx: 0 });
        }
        return;
      }
      return;
    }

    // 3. Pending inline approval captures [a], [s], [d], [esc]. Esc NEVER approves!
    const pending = stateRef.current.pendingApproval;
    if (pending && stateRef.current.runId) {
      if (key.name === "a") {
        runtime.respondToApproval(stateRef.current.runId, pending.approvalId, "allow_once");
        return;
      }
      if (key.name === "s" && pending.canApproveSession) {
        runtime.respondToApproval(stateRef.current.runId, pending.approvalId, "allow_session");
        return;
      }
      if (key.name === "d" || key.name === "escape") {
        runtime.respondToApproval(
          stateRef.current.runId,
          pending.approvalId,
          "deny",
          key.name === "escape" ? "Dismissed by user" : "Denied by user",
        );
        return;
      }
      return;
    }

    // 4. Main view global shortcuts
    if (key.name === "escape") {
      if (stateRef.current.runState !== "IDLE" && stateRef.current.runId) {
        runtime.cancelTask(stateRef.current.runId);
      } else if (activeSlashMatches.length > 0 || atMatch) {
        // Dismiss completion hint without clearing draft.
      }
      return;
    }

    if (key.shift && key.name === "tab") {
      if (stateRef.current.profile === "coding" || stateRef.current.profile === "unified") {
        const nextMode = stateRef.current.mode === "plan" ? "build" : "plan";
        switchSessionProfileMode({ mode: nextMode });
      } else {
        switchSessionProfileMode({ profile: "unified", mode: "build" });
      }
      return;
    }

    const currentDraft = promptInputRef.current?.plainText ?? draftRef.current;

    if (key.name === "tab") {
      if (atMatch && atMatch.files.length > 0) {
        const chosen = atMatch.files[fileMatchesIdx] ?? atMatch.files[0];
        if (chosen) {
          syncPromptValue(currentDraft.replace(/@[^\s]*$/, `@${chosen} `));
        }
        return;
      }
      if (activeSlashMatches.length > 0 && currentDraft.startsWith("/")) {
        const chosen = activeSlashMatches[slashMatchesIdx] ?? activeSlashMatches[0];
        if (chosen) syncPromptValue(chosen.command);
        return;
      }
      setOverlay({
        kind: "agents",
        selectedIdx:
          stateRef.current.profile === "unified"
            ? 0
            : stateRef.current.profile === "coding"
              ? 1
              : 2,
      });
      return;
    }

    if (key.ctrl && key.name === "v") {
      const pasted = readSystemClipboard();
      if (pasted.length > 0) {
        if (promptInputRef.current) {
          promptInputRef.current.insertText(pasted);
        } else {
          syncPromptValue(currentDraft + pasted);
        }
      }
      return;
    }
    if (key.ctrl && key.name === "y") {
      const selectedText = renderer.getSelection()?.getSelectedText();
      if (selectedText) {
        writeSystemClipboard(selectedText, renderer);
        pushSystemMessage("Copied selection to clipboard.");
      }
      return;
    }
    if (key.ctrl && key.name === "t") {
      setExpandedThinking((v) => !v);
      return;
    }
    if (key.ctrl && key.name === "e") {
      setExpandedToolId((prev) => (prev ? undefined : stateRef.current.selectedToolCallId));
      return;
    }
    if (key.ctrl && key.name === "d") {
      if (stateRef.current.lastDiff) {
        setOverlay({
          kind: "diff",
          target: stateRef.current.lastDiff.target,
          diffPreview: stateRef.current.lastDiff.diffPreview,
          applied: stateRef.current.lastDiff.applied,
          scrollOffset: 0,
        });
      }
      return;
    }
    if (key.ctrl && key.name === "o") {
      const targetId = stateRef.current.selectedToolCallId;
      for (const e of [...stateRef.current.entries].reverse()) {
        if (e.kind !== "assistant") continue;
        const found = e.turn.tools.find((t) => t.toolCallId === targetId);
        if (found?.artifactId) {
          try {
            const slice = runtime.artifactStore.readArtifactSlice({
              artifactId: found.artifactId,
              sessionId: stateRef.current.sessionId,
            });
            setOverlay({
              kind: "tool_detail",
              title: `${found.verb} ${found.target} (${found.artifactId})`,
              body: slice.content,
              scrollOffset: 0,
            });
          } catch {
            // Ignore unreadable artifact.
          }
          break;
        }
      }
      return;
    }
    if (key.ctrl && key.name === "r") {
      void openOverlayForCommand("/sessions");
      return;
    }
    if (key.ctrl && key.name === "p") {
      setOverlay({ kind: "palette", query: "", selectedIdx: 0 });
      return;
    }
    if (key.name === "?" && currentDraft.length === 0) {
      setOverlay({ kind: "help" });
      return;
    }
    if (key.name === "up") {
      if (activeSlashMatches.length > 0) {
        setSlashMatchesIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (atMatch && atMatch.files.length > 0) {
        setFileMatchesIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (!currentDraft.includes("\n") && currentDraft.length === 0 && inputHistory.length > 0) {
        const nextIdx = Math.min(inputHistory.length - 1, historyCursor + 1);
        setHistoryCursor(nextIdx);
        syncPromptValue(inputHistory[nextIdx] ?? "");
      }
      return;
    }
    if (key.name === "down") {
      if (activeSlashMatches.length > 0) {
        setSlashMatchesIdx((i) => Math.min(activeSlashMatches.length - 1, i + 1));
        return;
      }
      if (atMatch && atMatch.files.length > 0) {
        setFileMatchesIdx((i) => Math.min(atMatch.files.length - 1, i + 1));
        return;
      }
      if (historyCursor >= 0) {
        const nextIdx = historyCursor - 1;
        setHistoryCursor(nextIdx);
        syncPromptValue(nextIdx < 0 ? "" : (inputHistory[nextIdx] ?? ""));
      }
      return;
    }
    if (key.name === "pageup") {
      setStickyBottom(false);
      scrollRef.current?.scrollBy(-Math.max(4, Math.floor((height - 6) / 2)));
      return;
    }
    if (key.name === "pagedown" && !key.ctrl) {
      const sb = scrollRef.current;
      sb?.scrollBy(Math.max(4, Math.floor((height - 6) / 2)));
      if (sb && sb.scrollTop + sb.viewport.height + 2 >= sb.scrollHeight) {
        setStickyBottom(true);
        setHasNewOutput(false);
      }
      return;
    }
    if (key.name === "end" || (key.name === "pagedown" && key.ctrl)) {
      const sb = scrollRef.current;
      if (sb) {
        sb.scrollTo({ x: 0, y: sb.scrollHeight });
      }
      setStickyBottom(true);
      setHasNewOutput(false);
    }
  });

  const showWelcome = tuiState.entries.length === 0;

  return (
    <box
      ref={rootBoxRef}
      style={{
        flexDirection: "column",
        width: "100%",
        height: "100%",
        backgroundColor: theme.bg.canvas,
        paddingLeft: width >= 50 ? 2 : 0,
        paddingRight: width >= 50 ? 2 : 0,
        paddingTop: 1,
      }}
    >
      <box style={{ flexGrow: 1, minHeight: 0, width: "100%" }}>
        <scrollbox
          ref={scrollRef}
          viewportOptions={{ paddingRight: 1 }}
          verticalScrollbarOptions={{
            paddingLeft: 1,
            visible: true,
            trackOptions: {
              backgroundColor: theme.bg.surface,
              foregroundColor: theme.bg.border,
            },
          }}
          contentOptions={{ layoutMode: "list" }}
          style={{ flexGrow: 1, width: "100%" }}
          stickyScroll={stickyBottom}
          stickyStart="bottom"
          onMouseScroll={() => {
            const sb = scrollRef.current;
            if (!sb) return;
            const atBottom = sb.scrollTop + sb.viewport.height + 2 >= sb.scrollHeight;
            if (!atBottom && stickyBottomRef.current) {
              setStickyBottom(false);
            } else if (atBottom && !stickyBottomRef.current) {
              setStickyBottom(true);
              setHasNewOutput(false);
            }
          }}
        >
          {showWelcome && (
            <WelcomeView
              state={tuiState}
              gitBranch={gitBranch}
              theme={theme}
              glyphs={glyphs}
              width={width}
              height={height}
            />
          )}
          <ConversationView
            entries={tuiState.entries}
            pendingApproval={tuiState.pendingApproval}
            expandedThinking={expandedThinking}
            expandedToolId={expandedToolId}
            spinnerFrame={spinnerFrame}
            reducedMotion={reducedMotion}
            theme={theme}
            glyphs={glyphs}
            width={width}
          />
        </scrollbox>
      </box>

      {!stickyBottom && hasNewOutput && (
        <text style={{ fg: theme.brand.accent, flexShrink: 0 }}>
          {`${glyphs.pending} New output below — press End to follow`}
        </text>
      )}

      <OverlayHost
        overlay={overlay}
        state={tuiState}
        providerCatalog={runtime.listProviderCatalog()}
        configuredProviders={configuredProviders}
        theme={theme}
        glyphs={glyphs}
        width={width}
        apiKeyInputRef={apiKeyInputRef}
        onApiKeyInput={(val) =>
          setOverlay((curr) =>
            curr.kind === "connect_credentials" ? { ...curr, apiKeyInput: val } : curr,
          )
        }
        onApiKeySubmit={(val) => {
          if (overlay.kind === "connect_credentials") {
            verifyConnectCredentials(overlay.providerId, val);
          }
        }}
      />

      {activeSlashMatches.length > 0 &&
        overlay.kind === "none" &&
        (() => {
          const maxVisible = Math.max(4, Math.min(8, height - 10));
          const safeIdx = Math.min(slashMatchesIdx, activeSlashMatches.length - 1);
          const half = Math.floor(maxVisible / 2);
          const maxStart = Math.max(0, activeSlashMatches.length - maxVisible);
          const start = Math.max(0, Math.min(maxStart, safeIdx - half));
          const visibleSlice = activeSlashMatches.slice(start, start + maxVisible);
          return (
            <box style={{ flexDirection: "column", flexShrink: 0, marginBottom: 1 }}>
              {visibleSlice.map((m, i) => {
                const absIdx = start + i;
                const focused = absIdx === safeIdx;
                return (
                  <text key={m.command}>
                    <span style={{ fg: focused ? theme.brand.accent : theme.text.muted }}>
                      {focused ? `${glyphs.prompt} ` : "  "}
                    </span>
                    <span style={{ fg: theme.text.primary }}>{m.command.padEnd(14)}</span>
                    <span style={{ fg: theme.text.secondary }}>{m.description}</span>
                  </text>
                );
              })}
              {activeSlashMatches.length > maxVisible && (
                <text style={{ fg: theme.text.muted }}>
                  {`  ${start + 1}–${start + visibleSlice.length} of ${activeSlashMatches.length} · ↑↓ scroll · Tab complete · Enter run`}
                </text>
              )}
            </box>
          );
        })()}

      {atMatch && atMatch.files.length > 0 && overlay.kind === "none" && (
        <box style={{ flexDirection: "column", flexShrink: 0, marginBottom: 1 }}>
          {atMatch.files.map((f, idx) => (
            <text key={f}>
              <span style={{ fg: idx === fileMatchesIdx ? theme.brand.accent : theme.text.muted }}>
                {idx === fileMatchesIdx ? `${glyphs.prompt} ` : "  "}
              </span>
              <span style={{ fg: theme.text.code }}>{f}</span>
            </text>
          ))}
        </box>
      )}

      <box style={{ flexDirection: "row", flexShrink: 0, width: "100%", minHeight: 1 }}>
        <text style={{ fg: theme.brand.accent, flexShrink: 0 }}>{`${glyphs.prompt} `}</text>
        <textarea
          ref={promptInputRef}
          focused={overlay.kind === "none" && !tuiState.pendingApproval}
          placeholder="Ask ALHACKER or type /help..."
          placeholderColor={theme.text.muted}
          textColor={theme.text.primary}
          focusedTextColor={theme.text.primary}
          backgroundColor={theme.bg.canvas}
          focusedBackgroundColor={theme.bg.canvas}
          wrapMode="word"
          minHeight={1}
          maxHeight={6}
          keyBindings={[
            { name: "return", action: "submit" },
            { name: "kpenter", action: "submit" },
            { name: "linefeed", action: "newline" },
            { name: "return", shift: true, action: "newline" },
            { name: "return", meta: true, action: "newline" },
            { name: "j", ctrl: true, action: "newline" },
          ]}
          onContentChange={() => {
            const v = promptInputRef.current?.plainText ?? "";
            draftRef.current = v;
            setDraft(v);
            setSlashMatchesIdx(0);
            setFileMatchesIdx(0);
          }}
          onSubmit={() => {
            const v = promptInputRef.current?.plainText ?? draftRef.current;
            void submitPrompt(v);
          }}
          style={{
            flexGrow: 1,
          }}
        />
      </box>

      <StatusLine state={tuiState} theme={theme} glyphs={glyphs} width={width} />
    </box>
  );
}

export async function detectGitBranch(cwd: string): Promise<string | undefined> {
  if (!Bun.which("git")) return undefined;
  try {
    const res = await runSubprocess({
      argv: ["git", "rev-parse", "--abbrev-ref", "HEAD"],
      cwd,
      timeoutMs: 2000,
      signal: new AbortController().signal,
    });
    const branch = res.stdout.trim();
    return res.exitCode === 0 && branch ? branch : undefined;
  } catch {
    return undefined;
  }
}

export async function startInteractiveTui(options: {
  runtime: HarnessRuntime;
  sessionId?: string;
  workspaceRoot: string;
  unicode?: boolean;
  reducedMotion?: boolean;
  colorMode?: ColorMode;
}): Promise<void> {
  const gitBranch = await detectGitBranch(options.workspaceRoot);

  // Redirect console output away from alternate screen into logs/tui.log while TUI is active.
  const logDir = join(getDefaultDataDir(), "logs");
  let tuiLogDest: string | "silent" = "silent";
  try {
    mkdirSync(logDir, { recursive: true });
    tuiLogDest = join(logDir, "tui.log");
  } catch {
    tuiLogDest = "silent";
  }
  const tuiLogger = createLogger({ destination: tuiLogDest });
  const originalConsole = {
    log: globalThis.console.log,
    info: globalThis.console.info,
    warn: globalThis.console.warn,
    error: globalThis.console.error,
    debug: globalThis.console.debug,
  };
  const formatConsoleArgs = (args: unknown[]): string =>
    args
      .map((a) =>
        typeof a === "string" ? a : a instanceof Error ? (a.stack ?? a.message) : String(a),
      )
      .join(" ");
  globalThis.console.log = (...args: unknown[]) => tuiLogger.info(formatConsoleArgs(args));
  globalThis.console.info = (...args: unknown[]) => tuiLogger.info(formatConsoleArgs(args));
  globalThis.console.warn = (...args: unknown[]) => tuiLogger.warn(formatConsoleArgs(args));
  globalThis.console.error = (...args: unknown[]) => tuiLogger.error(formatConsoleArgs(args));
  globalThis.console.debug = (...args: unknown[]) => tuiLogger.debug(formatConsoleArgs(args));

  let renderer: Awaited<ReturnType<typeof createCliRenderer>>;
  try {
    renderer = await createCliRenderer({
      externalOutputMode: "passthrough",
      targetFps: 60,
      gatherStats: false,
      exitOnCtrlC: false,
      useKittyKeyboard: {},
      autoFocus: false,
      openConsoleOnError: false,
      consoleMode: "disabled",
      clearOnShutdown: true,
      useMouse: true,
    });
  } catch (err) {
    Object.assign(globalThis.console, originalConsole);
    throw err;
  }

  renderer.setTerminalTitle("ALHACKER");
  const root = createRoot(renderer);

  await new Promise<void>((resolveDone) => {
    let closed = false;
    const shutdown = () => {
      if (closed) return;
      closed = true;
      process.off("SIGINT", shutdown);
      process.off("SIGTERM", shutdown);
      process.off("SIGHUP", shutdown);
      void (async () => {
        try {
          root.unmount();
        } catch {
          // Ignore unmount errors during shutdown.
        }
        try {
          if (!renderer.isDestroyed) {
            renderer.setTerminalTitle("");
            renderer.destroy();
          }
          await renderer.closed.catch(() => {});
        } catch {
          // Ignore renderer destroy errors.
        }
        Object.assign(globalThis.console, originalConsole);
        options.runtime.close();
        resolveDone();
      })();
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    process.once("SIGHUP", shutdown);

    root.render(
      <TuiErrorBoundary
        onError={(err) => tuiLogger.error("TUI render error", { err: err.message })}
        onExit={shutdown}
      >
        <AppShell
          runtime={options.runtime}
          initialSessionId={options.sessionId}
          workspaceRoot={options.workspaceRoot}
          gitBranch={gitBranch}
          unicode={options.unicode ?? options.runtime.config.ui.unicode}
          reducedMotion={options.reducedMotion ?? options.runtime.config.ui.reducedMotion}
          colorMode={options.colorMode ?? options.runtime.config.ui.colorMode}
          onExit={shutdown}
        />
      </TuiErrorBoundary>,
    );
  });
}
