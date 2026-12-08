import { CalendarClock, Pause, Play, Plus, RefreshCw, XCircle } from "lucide-react";
import { useState } from "react";
import type { StudioAutomationItem, StudioProject } from "../../../shared/types.ts";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { apiFetch } from "../services/api.ts";

interface PreviewPayload {
  preview: {
    valid: boolean;
    error?: string;
    useNaturalField: boolean;
    definition: Record<string, unknown>;
    humanSummary: string;
  };
  engine: string;
}

export function AutomationPage({
  automations,
  workflows,
  projects,
  selectedProjectId,
  onRefresh,
}: {
  automations: StudioAutomationItem[];
  workflows: Array<{ id: string; steps: string[] }>;
  projects: StudioProject[];
  selectedProjectId?: string;
  onRefresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"natural" | "manual">("natural");
  const [nlRequest, setNlRequest] = useState("Every 1 minute, inspect the demo project and summarize findings");
  const [nlTimezone, setNlTimezone] = useState("UTC");
  const [previewData, setPreviewData] = useState<PreviewPayload | null>(null);

  const [name, setName] = useState("");
  const [project, setProject] = useState(selectedProjectId ?? "");
  const [triggerKind, setTriggerKind] = useState<"schedule" | "file" | "condition" | "application" | "webhook">("schedule");
  const [expression, setExpression] = useState("every:15m");
  const [filePath, setFilePath] = useState("README.md");
  const [fileEvent, setFileEvent] = useState<"created" | "changed" | "deleted">("changed");
  const [condState, setCondState] = useState<"exists" | "missing" | "nonempty">("exists");
  const [appEvent, setAppEvent] = useState("tests_failed");
  const [stepText, setStepText] = useState("Inspect the workspace and summarize current status.");
  const [maxRuns, setMaxRuns] = useState(10);

  const [historyId, setHistoryId] = useState<string | null>(null);
  const [historyRuns, setHistoryRuns] = useState<Array<{ id: string; state: string; started_at: string; tasks?: Array<{ step: number; taskId: string; status: string }> }>>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editStep, setEditStep] = useState("");
  const [editMaxRuns, setEditMaxRuns] = useState(10);
  const [emitEvent, setEmitEvent] = useState("tests_failed");
  const [emitKey, setEmitKey] = useState("run-1");
  const [wfId, setWfId] = useState("");
  const [wfSteps, setWfSteps] = useState("");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runPreview = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<PreviewPayload>("/api/automations/preview", {
        method: "POST",
        body: JSON.stringify({
          request: nlRequest,
          project: project || selectedProjectId,
          timezone: nlTimezone,
        }),
      });
      setPreviewData(res);
      if (!res.preview.valid && res.preview.error) setError(res.preview.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const confirmNaturalCreate = async () => {
    if (!previewData?.preview.valid) return;
    setError(null);
    try {
      const payload = previewData.preview.useNaturalField
        ? {
            confirmedByHuman: true,
            natural: {
              request: nlRequest,
              project: project || selectedProjectId,
              timezone: nlTimezone,
            },
          }
        : {
            confirmedByHuman: true,
            definition: previewData.preview.definition,
          };
      const res = await apiFetch<{ automation: StudioAutomationItem }>("/api/automations", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setPreviewData(null);
      setNotice(`Enabled persistent automation "${res.automation.name}" (${res.automation.automationId}).`);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const createManual = async () => {
    setError(null);
    setNotice(null);
    const trigger =
      triggerKind === "schedule"
        ? { kind: "schedule", expression, timezone: nlTimezone }
        : triggerKind === "file"
          ? { kind: "file", path: filePath, event: fileEvent }
          : triggerKind === "condition"
            ? { kind: "condition", path: filePath, state: condState }
            : triggerKind === "application"
              ? { kind: "application", event: appEvent }
              : { kind: "webhook" };
    try {
      const res = await apiFetch<{ automation: StudioAutomationItem }>("/api/automations", {
        method: "POST",
        body: JSON.stringify({
          confirmedByHuman: true,
          definition: {
            name: name.trim() || stepText.slice(0, 60),
            project: project || selectedProjectId,
            trigger,
            steps: [stepText.trim()],
            maxRuns,
            notify: true,
          },
        }),
      });
      setNotice(
        res.automation.webhookToken
          ? `Created webhook automation ${res.automation.automationId}. One-time webhook token: ${res.automation.webhookToken}`
          : `Created automation ${res.automation.automationId}.`,
      );
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const manage = async (id: string, action: "pause" | "resume" | "cancel" | "history") => {
    setError(null);
    try {
      const res = await apiFetch<{ result: { runs?: typeof historyRuns } }>(`/api/automations/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        body: "{}",
      });
      if (action === "history") {
        setHistoryId(id);
        setHistoryRuns(res.result.runs ?? []);
      } else {
        await onRefresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const saveEdit = async () => {
    if (!editingId) return;
    setError(null);
    try {
      await apiFetch(`/api/automations/${encodeURIComponent(editingId)}/edit`, {
        method: "POST",
        body: JSON.stringify({
          name: editName.trim() || undefined,
          steps: editStep.trim() ? [editStep.trim()] : undefined,
          maxRuns: editMaxRuns,
        }),
      });
      setEditingId(null);
      setNotice(`Updated automation ${editingId}.`);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-6 p-6 overflow-y-auto h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-[#e9e5dd]">Automation</h1>
          <p className="text-xs text-[#94908a]">
            Managed persistently by the ALHACKER Harness daemon (schedule, cron, file, condition, application & webhook triggers).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1 rounded border border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 text-xs text-[#e9e5dd]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {notice && (
        <div className="rounded border border-[#8fbf9f]/40 bg-[#8fbf9f]/10 px-3 py-2 text-xs text-[#8fbf9f] break-all">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-3 py-2 text-xs text-[#d97a7a]">
          {error}
        </div>
      )}

      {/* Creation Panel */}
      <section className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="inline-flex rounded border border-[#2b2b33] bg-[#1a1a1f] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab("natural")}
              className={`rounded px-3 py-1 ${tab === "natural" ? "bg-[#d9a05b]/20 text-[#d9a05b]" : "text-[#94908a]"}`}
            >
              Natural Language
            </button>
            <button
              type="button"
              onClick={() => setTab("manual")}
              className={`rounded px-3 py-1 ${tab === "manual" ? "bg-[#d9a05b]/20 text-[#d9a05b]" : "text-[#94908a]"}`}
            >
              Manual Configuration
            </button>
          </div>

          <select
            aria-label="Automation target project"
            value={project || selectedProjectId || ""}
            onChange={(e) => setProject(e.target.value)}
            className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1 text-xs text-[#e9e5dd]"
          >
            <option value="">Default selected project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.id})
              </option>
            ))}
          </select>
        </div>

        {tab === "natural" ? (
          <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={nlRequest}
                onChange={(e) => setNlRequest(e.target.value)}
                placeholder='e.g. "Every morning at 9 AM, review my project"'
                className="flex-1 rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-2 text-xs text-[#e9e5dd]"
              />
              <input
                value={nlTimezone}
                onChange={(e) => setNlTimezone(e.target.value)}
                placeholder="UTC"
                className="w-32 rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-2 font-mono text-xs text-[#e9e5dd]"
              />
              <button
                type="button"
                onClick={() => void runPreview()}
                className="rounded bg-[#d9a05b] px-4 py-2 text-xs font-medium text-[#1a1a1f]"
              >
                Preview Automation
              </button>
            </div>

            {previewData?.preview.valid && (
              <div className="rounded border border-[#d9a05b]/40 bg-[#1a1a1f] p-3.5 text-xs space-y-2">
                <div className="font-semibold text-[#d9a05b]">Resolved Automation Preview (Confirmation Required)</div>
                <div className="grid gap-1 sm:grid-cols-2 text-[#94908a]">
                  <div>Summary: <span className="text-[#e9e5dd]">{previewData.preview.humanSummary}</span></div>
                  <div>Engine: <span className="text-[#e9e5dd]">{previewData.engine}</span></div>
                  <div>Trigger: <span className="font-mono text-[#7d9bb5]">{JSON.stringify(previewData.preview.definition.trigger)}</span></div>
                  <div>Project: <span className="font-mono text-[#e9e5dd]">{String(previewData.preview.definition.project ?? "selected")}</span></div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPreviewData(null)}
                    className="rounded border border-[#2b2b33] px-3 py-1 text-xs text-[#94908a]"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmNaturalCreate()}
                    className="rounded bg-[#8fbf9f] px-3 py-1 text-xs font-semibold text-[#1a1a1f]"
                  >
                    Confirm & Enable
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Automation name"
                className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
              />
              <select
                value={triggerKind}
                onChange={(e) => setTriggerKind(e.target.value as typeof triggerKind)}
                className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
              >
                <option value="schedule">Schedule / Cron / One-Shot</option>
                <option value="file">File Watch Event</option>
                <option value="condition">File Condition</option>
                <option value="application">Application Event</option>
                <option value="webhook">Authenticated Webhook</option>
              </select>
              <input
                type="number"
                value={maxRuns}
                min={1}
                max={1000}
                onChange={(e) => setMaxRuns(Number(e.target.value) || 10)}
                placeholder="Max runs"
                className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
              />
            </div>

            {triggerKind === "schedule" && (
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  value={expression}
                  onChange={(e) => setExpression(e.target.value)}
                  placeholder="every:1m | once:5m | 0 9 * * *"
                  className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 font-mono text-[#7d9bb5]"
                />
                <input
                  value={nlTimezone}
                  onChange={(e) => setNlTimezone(e.target.value)}
                  placeholder="Timezone (UTC)"
                  className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 font-mono text-[#e9e5dd]"
                />
              </div>
            )}

            {(triggerKind === "file" || triggerKind === "condition") && (
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                  placeholder="Relative file path inside project"
                  className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 font-mono text-[#e9e5dd]"
                />
                {triggerKind === "file" ? (
                  <select
                    value={fileEvent}
                    onChange={(e) => setFileEvent(e.target.value as typeof fileEvent)}
                    className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
                  >
                    <option value="created">created</option>
                    <option value="changed">changed</option>
                    <option value="deleted">deleted</option>
                  </select>
                ) : (
                  <select
                    value={condState}
                    onChange={(e) => setCondState(e.target.value as typeof condState)}
                    className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
                  >
                    <option value="exists">exists</option>
                    <option value="nonempty">nonempty</option>
                    <option value="missing">missing</option>
                  </select>
                )}
              </div>
            )}

            {triggerKind === "application" && (
              <input
                value={appEvent}
                onChange={(e) => setAppEvent(e.target.value)}
                placeholder="Application event ID (e.g. tests_failed)"
                className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 font-mono text-[#e9e5dd]"
              />
            )}

            <textarea
              rows={2}
              value={stepText}
              onChange={(e) => setStepText(e.target.value)}
              placeholder="Agent instruction objective"
              className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
            />
            <button
              type="button"
              onClick={() => void createManual()}
              className="inline-flex items-center gap-1 rounded bg-[#d9a05b] px-4 py-1.5 font-medium text-[#1a1a1f]"
            >
              <Plus className="h-3.5 w-3.5" /> Create Automation
            </button>
          </div>
        )}
      </section>

      {/* Active & Persisted Automations */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-[#e9e5dd]">Configured Automations ({automations.length})</h2>
        {automations.length === 0 ? (
          <div className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 text-xs text-[#94908a]">
            No automations registered yet.
          </div>
        ) : (
          automations.map((a) => (
            <div key={a.automationId} className="rounded-lg border border-[#2b2b33] bg-[#202027] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-[#d9a05b]" />
                  <span className="text-xs font-semibold text-[#e9e5dd]">{a.name}</span>
                  <StatusBadge status={a.state} />
                  <span className="font-mono text-[11px] text-[#7d9bb5]">{a.project}</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  {a.state === "active" && (
                    <button
                      type="button"
                      onClick={() => void manage(a.automationId, "pause")}
                      className="inline-flex items-center gap-1 rounded border border-[#2b2b33] px-2 py-1 text-[#d9b26a] hover:bg-[#1a1a1f]"
                    >
                      <Pause className="h-3 w-3" /> Pause
                    </button>
                  )}
                  {a.state === "paused" && (
                    <button
                      type="button"
                      onClick={() => void manage(a.automationId, "resume")}
                      className="inline-flex items-center gap-1 rounded border border-[#2b2b33] px-2 py-1 text-[#8fbf9f] hover:bg-[#1a1a1f]"
                    >
                      <Play className="h-3 w-3" /> Resume
                    </button>
                  )}
                  {a.state !== "cancelled" && a.state !== "completed" && (
                    <button
                      type="button"
                      onClick={() => void manage(a.automationId, "cancel")}
                      className="inline-flex items-center gap-1 rounded border border-[#2b2b33] px-2 py-1 text-[#d97a7a] hover:bg-[#1a1a1f]"
                    >
                      <XCircle className="h-3 w-3" /> Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void manage(a.automationId, "history")}
                    className="rounded border border-[#2b2b33] px-2 py-1 text-[#94908a] hover:text-[#e9e5dd]"
                  >
                    History
                  </button>
                  {a.state !== "cancelled" && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(a.automationId);
                        setEditName(a.name);
                        setEditStep(a.steps[0] ?? "");
                        setEditMaxRuns(a.maxRuns);
                      }}
                      className="rounded border border-[#2b2b33] px-2 py-1 text-[#7d9bb5] hover:text-[#e9e5dd]"
                    >
                      Edit
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-3 font-mono text-[11px] text-[#94908a]">
                <span>{a.automationId}</span>
                <span>trigger: {JSON.stringify(a.trigger)}</span>
                {a.nextCheckAt && <span>next: {a.nextCheckAt}</span>}
                <span>maxRuns: {a.maxRuns}</span>
              </div>
              <div className="text-xs text-[#e9e5dd]">{a.steps.join(" → ")}</div>
            </div>
          ))
        )}
      </section>

      {editingId && (
        <section className="rounded-lg border border-[#7d9bb5]/40 bg-[#202027] p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#7d9bb5]">Edit Automation · {editingId}</span>
            <button type="button" onClick={() => setEditingId(null)} className="text-[#94908a]">
              Close
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Name"
              className="sm:col-span-2 rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
            />
            <input
              type="number"
              min={1}
              max={1000}
              value={editMaxRuns}
              onChange={(e) => setEditMaxRuns(Number(e.target.value) || 10)}
              className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
            />
          </div>
          <textarea
            rows={2}
            value={editStep}
            onChange={(e) => setEditStep(e.target.value)}
            className="w-full rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-[#e9e5dd]"
          />
          <button
            type="button"
            onClick={() => void saveEdit()}
            className="rounded bg-[#7d9bb5] px-3 py-1.5 font-medium text-[#1a1a1f]"
          >
            Save Changes
          </button>
        </section>
      )}

      {historyId && (
        <section className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#e9e5dd]">Execution History · {historyId}</span>
            <button type="button" onClick={() => setHistoryId(null)} className="text-[#94908a]">Close</button>
          </div>
          {historyRuns.length === 0 ? (
            <div className="text-xs text-[#94908a]">No executions recorded yet.</div>
          ) : (
            historyRuns.map((r) => (
              <div key={r.id} className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-2 text-xs flex flex-wrap gap-3">
                <StatusBadge status={r.state} />
                <span className="font-mono text-[#7d9bb5]">{r.id}</span>
                <span className="text-[#94908a]">{r.started_at}</span>
                {r.tasks?.map((t) => (
                  <span key={t.taskId} className="font-mono text-[#e9e5dd]">
                    step {t.step}: {t.taskId} ({t.status})
                  </span>
                ))}
              </div>
            ))
          )}
        </section>
      )}

      {/* Workflows & Application Events */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-2 text-xs">
          <div className="font-semibold text-[#e9e5dd]">Reusable Workflows ({workflows.length})</div>
          {workflows.map((w) => (
            <div key={w.id} className="rounded border border-[#2b2b33] bg-[#1a1a1f] p-2">
              <span className="font-mono text-[#7d9bb5]">{w.id}</span>: {w.steps.join(" → ")}
            </div>
          ))}
          <div className="flex gap-2 pt-1">
            <input
              value={wfId}
              onChange={(e) => setWfId(e.target.value)}
              placeholder="workflow-id"
              className="w-32 rounded border border-[#2b2b33] bg-[#1a1a1f] px-2 py-1 text-[#e9e5dd]"
            />
            <input
              value={wfSteps}
              onChange={(e) => setWfSteps(e.target.value)}
              placeholder="Step 1 | Step 2"
              className="flex-1 rounded border border-[#2b2b33] bg-[#1a1a1f] px-2 py-1 text-[#e9e5dd]"
            />
            <button
              type="button"
              onClick={() => {
                if (!wfId.trim() || !wfSteps.trim()) return;
                void apiFetch("/api/automations/workflows/save", {
                  method: "POST",
                  body: JSON.stringify({
                    id: wfId.trim(),
                    project: project || selectedProjectId,
                    steps: wfSteps.split("|").map((s) => s.trim()).filter(Boolean),
                  }),
                }).then(() => {
                  setWfId("");
                  setWfSteps("");
                  return onRefresh();
                });
              }}
              className="rounded bg-[#2b2b33] px-3 py-1 text-[#e9e5dd] hover:bg-[#383842]"
            >
              Save
            </button>
          </div>
        </section>

        <section className="rounded-lg border border-[#2b2b33] bg-[#202027] p-4 space-y-2 text-xs">
          <div className="font-semibold text-[#e9e5dd]">Emit Application Trigger Event</div>
          <p className="text-[#94908a]">
            Deliver a deduplicated event key to matching active application triggers.
          </p>
          <div className="flex gap-2">
            <input
              value={emitEvent}
              onChange={(e) => setEmitEvent(e.target.value)}
              placeholder="event"
              className="flex-1 rounded border border-[#2b2b33] bg-[#1a1a1f] px-2 py-1 font-mono text-[#e9e5dd]"
            />
            <input
              value={emitKey}
              onChange={(e) => setEmitKey(e.target.value)}
              placeholder="eventKey"
              className="flex-1 rounded border border-[#2b2b33] bg-[#1a1a1f] px-2 py-1 font-mono text-[#e9e5dd]"
            />
            <button
              type="button"
              onClick={() => {
                void apiFetch("/api/automations/emit", {
                  method: "POST",
                  body: JSON.stringify({
                    event: emitEvent.trim(),
                    eventKey: emitKey.trim(),
                    project: project || selectedProjectId,
                  }),
                }).then((r) => setNotice(`Delivered event: ${JSON.stringify(r)}`));
              }}
              className="rounded bg-[#7d9bb5] px-3 py-1 font-medium text-[#1a1a1f]"
            >
              Emit
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
