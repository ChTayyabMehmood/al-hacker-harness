---
name: terminal-ui
description: Ink & Ember visual tokens, single-column conversation stream, keyboard focus, and runtime event projection.
---

# Terminal UI (Ink & Ember)

## Authoritative Reference
Always consult [docs/design/DESIGN.md](../../../docs/design/DESIGN.md) before modifying `src/tui/`.

## Visual & Interaction Rules
- Palette tokens centralized in `src/tui/theme/tokens.ts` (`#1a1a1f` Ink, `#e9e5dd` Ivory, `#d9a05b` Ember `✻`/`❯`, `#8fbf9f` Sage, `#d9b26a` Amber, `#d97a7a` Clay, `#7d9bb5` Steel). No scattered hex literals.
- Single-column conversation stream, one compact status line, plain prompt `❯`, inline approvals, temporary overlays (`<= 70` cols or full-width on narrow terminals).
- Support `NO_COLOR`, `--no-unicode` ASCII fallback, `--reduced-motion`, and 80x24 / narrow (<40 cols) layouts.
- Escape dismisses overlays first without cancelling the active run; on main view, Esc cancels the active run; Esc NEVER approves a permission request.
- Neutralize ANSI/OSC escape sequences in displayed model/tool text.

## Verification
Test event projection reducers, keymap focus precedence, narrow-width layout formatting, and terminal restore cleanup.
