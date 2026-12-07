import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  DeepSeekProvider,
  HarnessConfigSchema,
  HarnessRuntime,
  ScriptedMockProvider,
  type ScriptedMockStep,
} from "../src/index.ts";
import { HARNESS_VERSION } from "../src/shared/version.ts";

export interface BenchmarkTask {
  id: string;
  category: string;
  title: string;
  prompt: string;
  mode: "plan" | "build";
  files: Record<string, string>;
  acceptanceCommand?: string[];
  acceptanceContains?: string;
  acceptanceFileContains?: { path: string; substring: string };
  mockPlan: Array<{ toolName: string; input: Record<string, unknown> }>;
}

export interface BenchmarkTaskResult {
  taskId: string;
  category: string;
  harnessVersion: string;
  mode: "mock" | "live";
  modelId: string;
  outcome: string;
  acceptancePassed: boolean;
  changedFiles: string[];
  steps: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  estimatedCostUsd: number | null;
  elapsedMs: number;
  errorReason?: string;
}

export interface CategorySummary {
  category: string;
  total: number;
  passed: number;
  passRate: number;
}

export interface BenchmarkSummary {
  total: number;
  passed: number;
  failed: number;
  passRate: number;
  mode: "mock" | "live";
  totalSteps: number;
  totalTokens: number;
  totalCachedTokens: number;
  totalElapsedMs: number;
  categoryStats: CategorySummary[];
  results: BenchmarkTaskResult[];
}

export async function runBenchmarkSuite(options?: {
  mode?: "mock" | "live";
  tasksPath?: string;
  limit?: number;
  modelId?: string;
}): Promise<BenchmarkSummary> {
  const mode = options?.mode ?? "mock";
  const tasksPath = options?.tasksPath ?? resolve(process.cwd(), "benchmarks/tasks.json");
  const allTasks = JSON.parse(readFileSync(tasksPath, "utf8")) as BenchmarkTask[];
  const tasks = options?.limit ? allTasks.slice(0, options.limit) : allTasks;
  const results: BenchmarkTaskResult[] = [];

  for (const task of tasks) {
    const ws = mkdtempSync(join(tmpdir(), `alhacker-bench-${task.id}-`));
    try {
      for (const [rel, content] of Object.entries(task.files)) {
        const full = join(ws, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content, "utf8");
      }

      const mockSteps: ScriptedMockStep[] = [
        ...task.mockPlan.map((step, i) => ({
          toolCalls: [
            { toolCallId: `b_${task.id}_${i}`, toolName: step.toolName, input: step.input },
          ],
        })),
        {
          textChunks: [`Completed ${task.title} (${Object.keys(task.files).join(", ")})`],
          finishReason: "stop",
        },
      ];

      const provider =
        mode === "live" ? new DeepSeekProvider() : new ScriptedMockProvider(mockSteps);
      const modelId = options?.modelId ?? (mode === "live" ? "deepseek-chat" : "mock-model-v1");

      const rt = new HarnessRuntime({
        dbPath: ":memory:",
        providers: [provider],
        config: HarnessConfigSchema.parse({
          provider: { defaultProvider: provider.id, defaultModel: modelId },
        }),
      });

      const session = rt.createSession({
        workspaceRoot: ws,
        profile: "coding",
        mode: task.mode,
        providerId: provider.id,
        modelId,
      });

      const res = await rt.submitTask({
        sessionId: session.id,
        prompt: task.prompt,
        approvalHandler: async () => ({ decision: "allow_session" }),
      });

      let acceptancePassed = res.outcome === "completed";
      if (acceptancePassed && task.acceptanceCommand) {
        const [bin, ...rest] = task.acceptanceCommand;
        const resolvedBin = bin === "bun" ? process.execPath : (bin ?? process.execPath);
        const proc = Bun.spawnSync([resolvedBin, ...rest], {
          cwd: ws,
          stdout: "pipe",
          stderr: "pipe",
        });
        acceptancePassed = proc.exitCode === 0;
      }
      if (acceptancePassed && task.acceptanceContains) {
        acceptancePassed = res.summary
          .toLowerCase()
          .includes(task.acceptanceContains.toLowerCase());
      }
      if (acceptancePassed && task.acceptanceFileContains) {
        try {
          const text = readFileSync(join(ws, task.acceptanceFileContains.path), "utf8");
          acceptancePassed = text.includes(task.acceptanceFileContains.substring);
        } catch {
          acceptancePassed = false;
        }
      }

      results.push({
        taskId: task.id,
        category: task.category,
        harnessVersion: HARNESS_VERSION,
        mode,
        modelId,
        outcome: res.outcome,
        acceptancePassed,
        changedFiles: res.changedFiles,
        steps: res.steps,
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        cachedInputTokens: res.usage.cachedInputTokens,
        estimatedCostUsd: res.usage.estimatedCostUsd,
        elapsedMs: res.elapsedMs,
        errorReason: res.errorMessage,
      });

      rt.close();
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  }

  const passed = results.filter((r) => r.acceptancePassed).length;
  const catMap = new Map<string, { total: number; passed: number }>();
  let totalSteps = 0;
  let totalTokens = 0;
  let totalCachedTokens = 0;
  let totalElapsedMs = 0;

  for (const r of results) {
    totalSteps += r.steps;
    totalTokens += r.inputTokens + r.outputTokens;
    totalCachedTokens += r.cachedInputTokens;
    totalElapsedMs += r.elapsedMs;
    const entry = catMap.get(r.category) ?? { total: 0, passed: 0 };
    entry.total += 1;
    if (r.acceptancePassed) entry.passed += 1;
    catMap.set(r.category, entry);
  }

  const categoryStats: CategorySummary[] = [...catMap.entries()].map(([category, st]) => ({
    category,
    total: st.total,
    passed: st.passed,
    passRate: st.total > 0 ? Number(((st.passed / st.total) * 100).toFixed(1)) : 0,
  }));

  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    passRate: results.length > 0 ? Number(((passed / results.length) * 100).toFixed(1)) : 0,
    mode,
    totalSteps,
    totalTokens,
    totalCachedTokens,
    totalElapsedMs,
    categoryStats,
    results,
  };
}

if (import.meta.main) {
  const live = process.argv.includes("--live");
  if (live && (!process.env.DEEPSEEK_API_KEY || process.env.ALHACKER_LIVE_TESTS !== "1")) {
    process.stderr.write("Live benchmark requires DEEPSEEK_API_KEY and ALHACKER_LIVE_TESTS=1\n");
    process.exit(2);
  }
  const summary = await runBenchmarkSuite({ mode: live ? "live" : "mock" });
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exit(summary.failed === 0 ? 0 : 1);
}
