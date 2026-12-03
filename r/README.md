# pkharness (R engine)

The R package that performs every pharmacometric calculation for pk-harness (ADR-0001, ADR-0004). It is licensed GPL-3 (see `LICENSE.md`), separately from the Apache-2.0 TypeScript code, and the two sides talk only through JSON messages between processes (ADR-0006). Nothing in `packages/` may embed R or load it as a library.

The JSON protocol, its entry point and the first methods arrive with the milestone 1 tracer bullet; see `docs/ARCHITECTURE.md`.
