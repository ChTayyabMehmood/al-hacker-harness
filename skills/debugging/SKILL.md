---
name: debugging
description: Root-cause reproduction, targeted inspection, regression tests, and verification.
profiles: coding
---

# Debugging Workflow

1. Reproduce the failure with the smallest failing test or command first.
2. Read the exact failing file and stack trace rather than guessing.
3. Fix the root cause, add a regression test that fails before and passes after, and re-run the test suite.
