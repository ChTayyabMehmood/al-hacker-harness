import { FolderPlus, FolderCheck } from "lucide-react";
import { useState } from "react";
import type { StudioProject } from "../../../shared/types.ts";
import { apiFetch } from "../services/api.ts";

export function ProjectsPage({
  harnessProjects,
  demoWorkspaces,
  selectedProjectId,
  selectedWorkspacePath,
  onSelectProject,
  onSelectWorkspacePath,
  onRefresh,
}: {
  harnessProjects: StudioProject[];
  demoWorkspaces: StudioProject[];
  selectedProjectId?: string;
  selectedWorkspacePath?: string;
  onSelectProject: (id: string) => Promise<void>;
  onSelectWorkspacePath: (path: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [demoName, setDemoName] = useState("");
  const [regId, setRegId] = useState("");
  const [regPath, setRegPath] = useState("");
  const [regMode, setRegMode] = useState<"plan" | "build">("build");
  const [regProfile, setRegProfile] = useState<"unified" | "coding" | "personal">("coding");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const createDemoWs = async () => {
    if (!demoName.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiFetch<{ workspace: { id: string; name: string; path: string } }>("/api/projects", {
        method: "POST",
        body: JSON.stringify({ kind: "studio-demo", id: demoName.trim() }),
      });
      setDemoName("");
      onSelectWorkspacePath(res.workspace.path);
      setMsg(`Created isolated Smart Agent workspace: ${res.workspace.path}`);
      await onRefresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const registerHarnessProject = async () => {
    if (!regId.trim() || !regPath.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      await apiFetch("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          kind: "harness",
          id: regId.trim(),
          name: regId.trim(),
          path: regPath.trim(),
          profile: regProfile,
          mode: regMode,
        }),
      });
      setMsg(`Registered harness project "${regId.trim()}" and granted Studio access.`);
      setRegId("");
      setRegPath("");
      await onRefresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-6 p-6 overflow-y-auto h-full">
      <div>
        <h1 className="text-lg font-semibold text-[#e9e5dd]">Projects & Workspaces</h1>
        <p className="text-xs text-[#94908a]">
          Harness projects govern native persistent tasks & automations. Studio Demo workspaces isolate Smart Agent coding jobs outside alhacker-harness.
        </p>
      </div>

      {msg && (
        <div className="rounded border border-[#8fbf9f]/40 bg-[#8fbf9f]/10 px-3 py-2 text-xs text-[#8fbf9f]">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded border border-[#d97a7a]/40 bg-[#d97a7a]/10 px-3 py-2 text-xs text-[#d97a7a]">
          {err}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Harness Projects */}
        <section className="space-y-3 rounded-lg border border-[#2b2b33] bg-[#202027] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#e9e5dd]">ALHACKER Registered Projects</h2>
            <span className="font-mono text-[11px] text-[#94908a]">{harnessProjects.length} granted</span>
          </div>

          <div className="space-y-2">
            {harnessProjects.length === 0 ? (
              <div className="rounded border border-[#2b2b33] bg-[#1a1a1f] p-3 text-xs text-[#94908a]">
                No harness projects granted yet. Register one below or run{" "}
                <code className="font-mono text-[#7d9bb5]">alhacker projects add &lt;id&gt; &lt;path&gt; --mode build</code>.
              </div>
            ) : (
              harnessProjects.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-2"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs font-medium text-[#e9e5dd]">
                      <span>{p.name}</span>
                      <span className="font-mono text-[11px] text-[#7d9bb5]">{p.id}</span>
                    </div>
                    <div className="text-[11px] text-[#94908a]">
                      profile: {p.profile} · mode: {p.mode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onSelectProject(p.id)}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs ${
                      selectedProjectId === p.id
                        ? "bg-[#d9a05b]/20 text-[#d9a05b]"
                        : "border border-[#2b2b33] text-[#e9e5dd] hover:border-[#d9a05b]/50"
                    }`}
                  >
                    <FolderCheck className="h-3.5 w-3.5" />
                    <span>{selectedProjectId === p.id ? "Selected" : "Select"}</span>
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2 border-t border-[#2b2b33] pt-3">
            <div className="text-xs font-medium text-[#e9e5dd]">Register Project via Operator</div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={regId}
                onChange={(e) => setRegId(e.target.value)}
                placeholder="project-id (e.g. demo)"
                className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-xs text-[#e9e5dd]"
              />
              <input
                value={regPath}
                onChange={(e) => setRegPath(e.target.value)}
                placeholder="/absolute/path/to/dir"
                className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 font-mono text-xs text-[#e9e5dd]"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={regProfile}
                onChange={(e) => setRegProfile(e.target.value as "unified" | "coding" | "personal")}
                className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2 py-1 text-xs text-[#e9e5dd]"
              >
                <option value="unified">unified</option>
                <option value="coding">coding</option>
                <option value="personal">personal</option>
              </select>
              <select
                value={regMode}
                onChange={(e) => setRegMode(e.target.value as "plan" | "build")}
                className="rounded border border-[#2b2b33] bg-[#1a1a1f] px-2 py-1 text-xs text-[#e9e5dd]"
              >
                <option value="build">build</option>
                <option value="plan">plan</option>
              </select>
              <button
                type="button"
                onClick={() => void registerHarnessProject()}
                className="ml-auto inline-flex items-center gap-1 rounded bg-[#d9a05b] px-3 py-1 text-xs font-medium text-[#1a1a1f]"
              >
                <FolderPlus className="h-3.5 w-3.5" /> Register & Grant
              </button>
            </div>
          </div>
        </section>

        {/* Studio Isolated Demo Workspaces */}
        <section className="space-y-3 rounded-lg border border-[#2b2b33] bg-[#202027] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#e9e5dd]">Smart Agent Isolated Demo Workspaces</h2>
            <span className="font-mono text-[11px] text-[#7d9bb5]">Safe non-harness dirs</span>
          </div>
          <div className="space-y-2">
            {demoWorkspaces.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between rounded border border-[#2b2b33] bg-[#1a1a1f] px-3 py-2"
              >
                <div className="min-w-0 pr-2">
                  <div className="text-xs font-medium text-[#e9e5dd]">{w.name}</div>
                  <div className="truncate font-mono text-[11px] text-[#7d9bb5]">{w.path}</div>
                </div>
                <button
                  type="button"
                  onClick={() => w.path && onSelectWorkspacePath(w.path)}
                  className={`rounded px-2.5 py-1 text-xs ${
                    selectedWorkspacePath === w.path
                      ? "bg-[#7d9bb5]/20 text-[#7d9bb5]"
                      : "border border-[#2b2b33] text-[#e9e5dd] hover:border-[#7d9bb5]/50"
                  }`}
                >
                  {selectedWorkspacePath === w.path ? "Active" : "Use"}
                </button>
              </div>
            ))}
          </div>

          <div className="flex gap-2 border-t border-[#2b2b33] pt-3">
            <input
              value={demoName}
              onChange={(e) => setDemoName(e.target.value)}
              placeholder="New demo workspace name (e.g. task-app)"
              className="flex-1 rounded border border-[#2b2b33] bg-[#1a1a1f] px-2.5 py-1.5 text-xs text-[#e9e5dd]"
            />
            <button
              type="button"
              onClick={() => void createDemoWs()}
              className="inline-flex items-center gap-1 rounded bg-[#7d9bb5] px-3 py-1.5 text-xs font-medium text-[#1a1a1f]"
            >
              <FolderPlus className="h-3.5 w-3.5" /> Create
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
