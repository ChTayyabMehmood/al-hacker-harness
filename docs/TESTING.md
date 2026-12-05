# ALHACKER HARNESS — Testing Guide

See [DEVELOPMENT.md](DEVELOPMENT.md) for test categories and [PLAN.md](../PLAN.md) section 14 for the verification matrix (`RT01–RT07`, `PR01–PR03`, `SEC01–SEC06`, `COD01–COD04`, `CTX01–CTX03`, `SK01`, `DB01–DB03`, `UI01–18`, `CLI01–02`, `PER01–02`, `MCP01`, `SUB01`, `SCH01`, `PKG01`, `BEN01`).

- Run all deterministic tests: `bun test`
- Run unit tests: `bun run test:unit`
- Run security tests: `bun run test:security`
- Run E2E tests: `bun run test:e2e`
- Live DeepSeek smoke tests require `ALHACKER_LIVE_TESTS=1` and `DEEPSEEK_API_KEY` and are never executed automatically in CI.
