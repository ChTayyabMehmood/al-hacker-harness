# ADR 0005: Native coding-only runtime

Status: accepted for the reset; implementation and qualification remain in progress. Date: 2026-12-09.

## Decision

Continue from the current native TypeScript/Bun runtime rather than revert to `2b4cdf9`. Use the earlier commit as a comparison and recovery reference. Remove the retired service, scheduler, Studio, external coding adapter and their feature-specific tests from the active tree; their committed history is preserved on `archive/pre-coding-reset-2026-12-09`. Keep database migrations and existing data, including legacy service tables, intact. Resolve historical profile values to coding for normal local runs without rewriting the recorded values.

## Reasons and implications

`2b4cdf9` contains the multi-provider coding stack, discovery, LSP, Git, terminal and recorded small live checks, but also personal features. The later tree contains substantial SQLite locking, leases and interrupted-tool pairing fixes as well as output visibility improvements. Discarding those changes wholesale would lose relevant recovery work. The comparison does not establish the root cause of the university demonstration failures or prove either version generally reliable; further targeted testing is required.

The service and Studio test suites exercise products removed from the active scope, so those tests are retained in the archival Git history rather than being counted as tests of the new product. Relevant Plan-mode, workspace trust, sensitive command and output-visibility checks were retained in the native policy suite. Session tables are not deleted. A deterministic test verifies an explicit local fork of a historical managed session preserves its source and pairs an unconfirmed tool call without executing it. Direct managed-session execution remains restricted.
