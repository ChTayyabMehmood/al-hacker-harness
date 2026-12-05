# Self-Development & Operations Guide

## 1. Building and Installing a Stable Binary

Keep the stable binary outside your active working source checkout so self-development edits never overwrite the running agent:

```sh
bun install --frozen-lockfile
bun run build:exe
mkdir -p ~/.local/bin
cp dist/alhacker ~/.local/bin/alhacker-stable
```

Retain the previous binary (`~/.local/bin/alhacker-stable.prev`) and commit SHA before promoting a new build.

## 2. Configuring DeepSeek

Set an environment variable or configure interactively via `/connect` inside `alhacker`:

```sh
export DEEPSEEK_API_KEY="sk-..."
alhacker doctor --json
```

Notice: online model requests send relevant prompt, repository instructions, and tool output context to the selected provider API. Credentials are never written to SQLite, logs, or project config.

## 3. Safe Self-Development Workflow

1. Create an isolated Git worktree or branch for the change:
   ```sh
   git worktree add ../alhacker-wt-feature -b feat/my-change
   ```
2. Launch `~/.local/bin/alhacker-stable --cwd ../alhacker-wt-feature`.
3. Investigate in `plan` mode (`Shift+Tab` or `/plan`), then switch to `build` mode (`Shift+Tab` or `/build`) when ready to apply edits.
4. Review inline approvals (`[a]` once, `[s]` session rule, `[d]` deny) and inspect diffs (`Ctrl+D` or `git diff`).
5. Run independent verification:
   ```sh
   bun run format:check && bun run lint && bun run typecheck && bun test
   ```
6. Resume interrupted sessions via `alhacker --session <id>` or `/sessions` (`Ctrl+R`).

## 4. Running Benchmarks

- Deterministic harness mechanics check (20-task mock suite):
  ```sh
  bun run benchmarks/runner.ts
  ```
- Live DeepSeek benchmark (opt-in, consumes API budget):
  ```sh
  ALHACKER_LIVE_TESTS=1 DEEPSEEK_API_KEY="sk-..." bun run benchmarks/runner.ts --live
  ```
