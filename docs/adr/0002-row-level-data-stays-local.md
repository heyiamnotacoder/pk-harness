# Identifiers and bulk patient data never enter the Agent's context

On a consumer Claude or ChatGPT subscription, everything in the conversation is sent to the AI vendor, while dosing and concentration records are health data covered by India's DPDP Act and by ethics-committee approvals. Datasets are de-identified on import and stay on the user's machine, and Tools run locally. For patient-derived Datasets the Agent may see:

- the Dataset Profile and aggregate Tool outputs;
- per-subject results (such as individual NCA parameters or individual parameter estimates) under pseudonymous IDs;
- during Dose Individualization, the de-identified values of the one patient being dosed.

It may never see Identifiers (names, hospital numbers, dates of birth, calendar dates), bulk Dataset tables, or plot images that show every observation; it gets numeric Diagnostic Summaries instead. We chose this split over a total ban on individual values because TDM teaching needs the Agent to reason about a single case, while the guarantee that matters to ethics committees (nothing identifiable, and never the Dataset itself, leaves the machine) still holds.

## Consequences

- Any step that would need the Agent to read bulk rows must be built as a Tool instead.
- Each Dataset carries a Dataset Origin; a patient-derived Dataset locks its Project to Strict mode, because an Agent with shell access could read the Dataset file directly.
- For public and simulated Datasets the Agent also gets plot images; comparing the two conditions is a result for the paper.
