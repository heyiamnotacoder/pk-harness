# The Agent orchestrates; only Tools produce numbers

Language-model agents give different numeric answers to the same pharmacometric task across runs (Pritchard-Bell et al., CPT:PSP 2026, doi:10.1002/psp4.70317, saw recommended doses range from 100 to 800 mg). That is unacceptable for analyses meant to be published and, later, used clinically. So the Agent may plan, choose Tool arguments and interpret Tool output, but every number in a result comes from a deterministic Tool run that is recorded and can be re-executed from its saved inputs. Code the Agent writes freely is never a source of reported numbers.

## Consequences

- Any analysis the product supports must exist as a Tool first; the Agent cannot fill gaps by improvising calculations.
- Tools carry the validation burden, so each one needs reference tests against known results.
- Reports hold numbers only as references to Run outputs, and a provenance check flags any number in the Agent's text that traces to no Run.
