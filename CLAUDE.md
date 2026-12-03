## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for heyiamnotacoder/pk-harness, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Building pk-harness

- Read `docs/ARCHITECTURE.md` before adding or importing a package or module: packages and modules are deep modules reached only through their entry points, and package layering is enforced by `pnpm lint:boundaries`.
- `docs/PLAN.md` lists the work units, their scope and what each waits for. Unit status lives in GitHub issues, not in that file.
- `pnpm check` runs typecheck, lint, boundaries, formatting and tests; it must pass before merging. Tests that run Tools need R with the `PKNCA` and `jsonlite` packages (on Ubuntu: `apt-get install r-base-core r-cran-jsonlite`, then `install.packages("PKNCA")`); without them those tests are skipped locally and fail in CI.
- Run the CLI from source with `node --conditions=@pkh/source packages/cli/src/main.ts`.
