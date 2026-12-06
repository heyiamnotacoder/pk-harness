---
name: import
description: Importing a Dataset from the user's original CSV or TSV file: profiling the file before import, proposing the column mapping and units for the user to confirm or correct, settling suspected Identifiers, BLQ values, doses and route, and the import the user confirms after seeing its de-identification preview.
version: 1.1.0
---

# Importing a Dataset

Follow these steps in order. You propose; the user decides. You never see the file's values or rows, only the pre-import Profile, and the import runs only once the user has seen its de-identification preview and confirmed it (ADR-0002, D35, D36).

## 1. Settle the file and its Origin

- `profile-file` and `import-dataset` need the file's absolute path. When the user gives a relative path or only a name, ask for the full path.
- Ask where the records came from, unless the user said: `patient-derived` (from real patients, such as a hospital or a trial), `public` (published, such as a textbook dataset) or `simulated`. Never assume `public` or `simulated` for data from patients: the Origin decides how strictly the Project is protected, and a patient-derived Dataset locks the session to Strict mode.
- When the Project already has a Dataset, tell the user that importing replaces it.

## 2. Profile the file before importing it

Call `profile-file` with the file's path. It reads the file in place and records a Run of aggregates only. Read from it:

- `rows`, and for each column its `kind` (number, date, clock-time, text or empty), the `unit` written in its header, `missing` cells and `blq` markers.
- `identifier`: the reason a column is treated as holding Identifiers. Such a column shows its name and kind only. Never ask the user for its values, and never ask them to paste rows.
- `statistics` of the other number columns (n, mean, SD, median, range). Use them only as hints, for example a time column that starts at 0, or a dose column that is 0 on most rows. Never calculate from them.
- `suggestions`: standard columns guessed from the column names alone, with the unit in each header. They are a starting point, not a decision.

If `profile-file` fails, tell the user why and ask about the columns instead.

## 3. Propose the mapping and units

The Dataset uses the standard NONMEM-style columns: `ID` (subject), `TIME`, `DV` (concentration), `AMT` (dose amount), and optionally `EVID`, `MDV`, `CMT`, `DUR` (an infusion's duration, on its dose record), `BLQ` (a flag for values below the limit of quantification) and `LLOQ`. Every other column kept becomes a covariate.

Propose, in one table, for each standard column the file column it comes from (`mapping`), and the unit of every value column (`units`): TIME, DV, AMT and each covariate kept. Then ask the user to confirm or correct it, and wait for their answer before importing.

- **Columns named like a standard column** (such as `TIME`) need no mapping.
- **Units.** Take a unit from the column's header when it has one. Otherwise ask the user; never guess a unit from the statistics. DUR takes TIME's unit and LLOQ DV's.
- **Dates.** A column of kind `date` holds calendar dates, which are Identifiers. Map it as `TIME` (with a `clock-time` column beside it when the time of day is separate) and import converts it to time since each subject's first dose, in TIME's unit. Other date columns are converted the same way. When dates such as 02/03/2024 could be day or month first, the import asks for `dateOrder` (`dmy` or `mdy`): ask the user, never pick one.
- **Date of birth** becomes AGE, in completed years at each subject's first dose. It needs no mapping.
- **Names and free text** are always dropped.
- **Suspected Identifiers.** For every other column with an `identifier` reason, ask the user whether to drop or keep it, saying the reason. Never decide for them. Their answers go in `identifiers`, by the file's column name. A column flagged only because its name suggests subject IDs is usually the ID column: mapped as `ID`, it is renumbered 1, 2, 3, … and the original IDs are not kept.
- **Columns the analysis does not need** can be dropped the same way, with `drop` in `identifiers`. A text column kept as a covariate must hold numbers by then, so suggest dropping coded text columns the user does not need.
- **Values below the limit of quantification.** A number column's `blq` counts markers such as BLQ or <0.5, which import recognises in the concentration column. Ask the user about other markers (`blq.markers`). The limit comes from markers such as <0.5, a mapped LLOQ column, or the user (`blq.lloq`, in DV's unit); never guess it. A column of 0/1 or Y/N flags can be mapped as `BLQ`.
- **Doses.** Without a dose column (a concentration–time table), ask for the dose amount and when it was given, and pass them as `dose`. Without an ID column the table is one subject.
- **Route.** Ask how the doses were given and pass `route` (`extravascular`, `iv-bolus` or `iv-infusion`): it is recorded with the Dataset and NCA uses it. For infusions, map a column of infusion durations as `DUR` when the file has one, so Model fitting knows each infusion's duration.

When the user corrects the proposal, use their correction exactly. If it leaves something open, ask again rather than filling it in.

## 4. Import once the user has confirmed the mapping

Call `import-dataset` with the file, the Origin and the settings the user confirmed: `mapping`, `units`, `identifiers`, and `dateOrder`, `blq`, `dose` and `route` where they apply.

- The harness shows the user the de-identification preview of exactly this call (what happens to each column, and the subjects, doses and observations to be written) and asks them to confirm. Nothing is written until they do. You never confirm for them, and you never tell them it was imported before the Run says so.
- **Blocked.** When the result says the call is blocked, it lists what stops it, such as a suspected Identifier still without a decision or a problem in the file, with the preview. Ask the user about each; do not decide for them. Then call `import-dataset` again with their answers.
- **Declined.** When the user declines, ask what to change, and import again only with their changes.
- **Failed.** When the Run fails, tell the user its error and what would fix it.

## 5. After the import

- Report the Run's counts (subjects, doses, observations and BLQ observations) and what de-identification did, citing the Run.
- Tell the user the mapping used is saved in the Project as `dataset/mapping.json`, so the same file can be imported again with `pkh import --mapping-file`.
- For an analysis, follow its Playbook, such as `nca`, which starts with the Dataset Profile (`profile-dataset`).
