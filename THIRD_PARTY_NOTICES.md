# Third-Party Notices

**ALHACKER HARNESS** is developed primarily as standalone original TypeScript source code, and adapts selected utility algorithms and provider compatibility rules from MIT-licensed upstream projects as documented in `docs/UPSTREAM_REFERENCES.md`.

All third-party runtime packages installed via Bun/npm retain their original licenses in `node_modules/`. Below are the notices for source-level patterns and adapted utilities derived from upstream repositories.

---

## 1. OpenCode (`https://github.com/anomalyco/opencode`)
- **Pinned Revisions:**
  - `b1134be8f3631b2070a35c49bc7fea60767d55e8`
  - `aaef390ee471ba122b1caea9995c897ce510184c`
- **Files Referenced / Adapted:**
  - `packages/ai/src/provider-error.ts`
  - `packages/ai/src/providers/*.ts`
  - `packages/core/src/plugin/provider/*.ts`
  - `packages/core/src/tool/plugin/{edit,read,grep,write,shell}.ts`
  - `packages/core/src/session/thinking-signature.ts`
  - `packages/core/src/session/runner/prompt/system.txt`
  - `packages/tui/src/{app,routes/session/index,component/prompt/index,util/renderer,util/selection}.tsx?`
- **License Notice:**

```text
MIT License

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 2. OpenClaw (`https://github.com/openclaw/openclaw`)
- **Pinned Revision:** `522485147eb179ad8c5ea4c68cbf242c0322a419`
- **Files Referenced / Adapted:**
  - `packages/ai/src/env-api-keys.ts`
  - `packages/ai/src/internal/retry-after.ts`
  - `packages/ai/src/transcript-transform.ts`
  - `packages/ai/src/transports/openai-completions-compat.ts`
- **License Notice:**

```text
MIT License

Copyright (c) 2026 OpenClaw Foundation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
