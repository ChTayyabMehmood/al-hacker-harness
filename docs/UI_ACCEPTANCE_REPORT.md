# UI Acceptance Report (Ink & Ember)

Verification covers OpenTUI + React component rendering (`testRender`), real Linux PTY execution (`tests/e2e/pty-ui.test.tsx`), accessibility flags (`NO_COLOR`, `--no-unicode`, `--reduced-motion`), same-session profile/mode switching, and responsive layouts.

## Verified Surfaces (`UI01–UI18`, Switching & Telemetry)
| Surface / Check | Coverage | Result | Evidence |
| --- | --- | --- | --- |
| Welcome (`UI01`), Status Line, Single-Column Conversation (`UI02`) | Viewport widths `40x15`, `80x24`, `160x50` | Pass | `tests/unit/tui.test.tsx`, `tests/e2e/pty-ui.test.tsx` |
| Slash Completion Window (`/`), `/doct` Prefix Run, Single-Arrow Scroll | Full `26`-command canonical palette (`/coding`, `/personal`, `/plan`, `/build`, etc.) & 1-step navigation | Pass | `tests/unit/tui.test.tsx` |
| Same-Session Profile & Mode Switching | `/coding`, `/personal`, `/plan`, `/build`, `/agents`, `Tab`, `Shift+Tab` continuity without restarting | Pass | `tests/unit/usability-telemetry.test.ts`, `tests/unit/p0-permissions.test.ts` |
| `/stats` Per-Request Token Breakdown | Uncached vs cached input, system, tools, history, and tool results breakdown rendering | Pass | `src/tui/overlays/OverlayHost.tsx`, `tests/unit/usability-telemetry.test.ts` |
| Thinking Accordion (`Ctrl+T`), Tool Rows & Inspection (`Ctrl+E`), Approvals (`a`/`s`/`d`/`Esc`) | Live state transitions, Esc denial | Pass | `tests/unit/tui.test.tsx` |
| Markdown Headings, Bullet Lists, Inline Steel Code, Tables, Blockquotes & Fenced Code Blocks | Zero React duplicate-key warnings (`console.error` spy + live stream test) | Pass | `tests/e2e/pty-ui.test.tsx` |
| Uncontrolled Multiline Composer (`<textarea>`), `Ctrl+V` Paste & Streaming Typing Isolation | Typing during multi-chunk streams with zero key loss/duplication | Pass | `src/tui/app.tsx`, `tests/e2e/pty-ui.test.tsx` |
| Scroll Lock (`PageUp`/`PageDown`/`End`), Mouse Wheel & Selection Clipboard (`onMouseUp`/`Ctrl+Y`) | Sticky scroll toggles + `minHeight: 0` / `layoutMode: "list"` viewport | Pass | `src/tui/app.tsx`, `src/tui/input/clipboard.ts`, `tests/e2e/pty-ui.test.tsx` |
| OpenTUI Error/Console Isolation (`openConsoleOnError: false`, `TuiErrorBoundary`, `logs/tui.log`) | Real PTY startup (`./dist/alhacker`), resize & exit without debug popup overlay | Pass | `src/tui/app.tsx`, `tests/e2e/pty-ui.test.tsx` |
| `/connect` Search, Bracketed Paste, Granular Statuses & 1-Token Test (`t`) | Local HTTP + OpenTUI input tests | Pass | `tests/unit/tui.test.tsx`, `tests/unit/provider-ux-switching.test.tsx` |
| Custom Provider Wizard (`connect_custom`), `/providers`, `/disconnect`, `/models` Search | Field navigation, live filter, recent pinning | Pass | `tests/unit/provider-ux-switching.test.tsx` |
| Real Linux PTY + Dynamic Resize (`40x15`..`160x50`) + `Ctrl+C` Cleanup | `SIGWINCH`, alternate-screen exit `\x1b[?1049l` | Pass | `tests/e2e/pty-ui.test.tsx` |
| Accessibility (`NO_COLOR=1`, `--no-unicode`, `--reduced-motion`) | Brand RGB codes suppressed; ASCII `> ` fallback active | Pass | `tests/e2e/pty-ui.test.tsx` |
