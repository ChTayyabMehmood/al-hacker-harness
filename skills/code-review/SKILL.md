---
name: code-review
description: Review diffs for correctness, edge cases, permissions, error handling, and missing tests.
profiles: coding
---

# Code Review

1. Inspect `git_status` and `git_diff` first.
2. Check for unvalidated external inputs, swallowed errors, race conditions, and missing tests.
3. Report findings ordered by severity with exact file paths and line numbers.
