# Qualification Report — OpenCode Parity, P0 Stabilization & Production Hardening

## Summary Verdict
- **Deterministic Engineering Suite:** **PASS** (125 files formatted/linted, strict `tsc --noEmit` clean, 92 unit/integration/E2E pass + 1 env-gated live test, 7 security pass, 13 E2E pass, 100/100 mock benchmark tasks pass, bundle build & compiled `./dist/alhacker` binary verified in real Linux PTY).
- **Targeted Live DeepSeek Cloud Verification (`deepseek-chat`):** **PASS** — verified live connection discovery, Markdown streaming (`MarkdownText` zero duplicate React keys), real TypeScript bug fix (`src/math.ts` + `bun test` pass), external directory creation (`mkdir` prompting `outside-workspace:...` and succeeding upon user `[a]` approval), and same-session Plan -> Build mode transition.
- **Full 100-Task Live Cloud Benchmark (`BEN01 --live`):** **DEFERRED** (intentionally limited live spend to 4 targeted `deepseek-chat` verification tasks plus discovery validation to conserve user API credits).

## Key Root Causes Fixed & Verified
1. **Problem B (`line_3_span_0` React Duplicate Keys):** `src/tui/components/MarkdownText.tsx` replaced `split()` char-offset keys (`charOffset === 0` collision on empty splits before leading inline code/bold) with unique monotonic scope/line/span IDs plus table & blockquote support. Verified with `console.error` spy and live streamed Markdown (`0` duplicate-key warnings).
2. **Problem C (TUI Corruption, Debug Console Bleed & Prompt Echo/Loss):**
   - Configured `createCliRenderer` cleanly (`openConsoleOnError: false`, `consoleMode: "disabled"`, `autoFocus: false`, `useKittyKeyboard: {}`, `targetFps: 60`, `gatherStats: false`, `useMouse: true`) and awaited `renderer.closed` on exit/SIGHUP.
   - Wrapped `AppShell` in `TuiErrorBoundary` and routed active-TUI `console.*` calls into `~/.alhacker/logs/tui.log`.
   - Fixed `<scrollbox>` layout (`minHeight: 0` wrapper, `viewportOptions: { paddingRight: 1 }`, `contentOptions: { layoutMode: "list" }`, `flexShrink: 0` on conversation children) and `StatusLine` width truncation.
   - Replaced controlled `<input value={draft}>` with uncontrolled multiline `<textarea>` + imperative `syncPromptValue` + `Ctrl+V`/`Ctrl+Y`/selection clipboard integration, eliminating cursor-reset and streaming keystroke corruption.
3. **Problem A (Default Mode & External Directory Execution):**
   - Changed default `coding` execution mode to `build` (`src/config/schema.ts`), expanded `~`/`~/` to `os.homedir()` in `resolveCanonicalTarget`, allowed explicit session approval (`canApproveSession`) for external read/write targets (`delete` and sensitive credentials remain strictly protected), enabled `mkdirTool` on both `coding` and `personal`, fixed `CheckpointManager` directory `EISDIR` crash, and aligned `CODING_PROFILE`/`PERSONAL_PROFILE` prompts with OpenCode (`Shift+Tab` / `/build` in same session).
4. **OpenCode Tool & MCP Compatibility (`aaef390ee`, MIT):**
   - `read` supports paginated directory listings plus `offset`/`limit` parameter aliases.
   - `grep` supports optional `include` glob filter across both `rg` and TypeScript fallback.
   - `alhacker mcp import <file>` imports OpenCode (`opencode.json` `mcp`) and standard `mcpServers` JSON/JSONC configs with `trusted=false` enforced by default.
