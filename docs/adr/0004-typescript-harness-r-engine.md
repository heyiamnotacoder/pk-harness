# TypeScript harness, R as the compute engine, no Python

The harness, the Tools, de-identification, the Dataset Profile and report building are written in TypeScript (Node). Every pharmacometric calculation runs in R (nlmixr2, rxode2, PKNCA), because those engines are validated and accepted by reviewers. Python, the usual choice in scientific tooling, was dropped so that users install only two runtimes; it had no job left once the Tools moved into the harness's own tool list.

## Consequences

- Node talks to one long-lived R process per Project over JSON; latency work happens at that boundary (pre-warming, compiled-Model cache), never by moving calculations into TypeScript. TypeScript fast paths for NCA and closed-form models were considered and rejected: two implementations of the same calculation double the validation work and risk disagreeing.
- Users still need R plus a compiler, because rxode2 and nlmixr2 compile each model to C when it runs; `pkh doctor` exists to make that bearable.

## Amendment (2026-12-03)

The Dataset Profile's statistics and plots are computed in R; TypeScript only assembles the Profile and enforces that it holds aggregates. Listing the Profile under TypeScript above contradicted the rule that no calculation is reimplemented in TypeScript (ROADMAP D25), and its plots need R anyway. De-identification stays in TypeScript: it prepares data before anything is written and produces no analysis results.
