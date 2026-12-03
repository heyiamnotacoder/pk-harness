# Apache-2.0 harness, GPL-3 R helper package, joined only by JSON between processes

The TypeScript harness is Apache-2.0 to keep commercial use open. The R helper package that calls nlmixr2, rxode2 and PKNCA is GPL-3, because an R package built on GPL packages is widely treated as a derived work. The two communicate only through JSON messages between separate processes, never by linking, so the GPL does not extend to the harness. Users install the R packages themselves; the harness does not bundle them.

## Consequences

- Nothing in the TypeScript code may embed R, load R as a library, or ship GPL or AGPL code (PKNCA and posologyr are AGPL).
- A contributor moving code across the boundary must keep each side's licence.
