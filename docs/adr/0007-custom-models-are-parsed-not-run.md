# Custom Models are parsed and checked, never run as R code

A Custom Model (D16) is written in nlmixr2's model language, which is R syntax: an `ini()` block and a `model()` block inside an R function. Evaluating that text would let whoever wrote it run any R code on the user's machine, read the Dataset file or reach the network, and the text usually comes from the Agent. In Strict mode the Agent may only call Tools (D15), and a patient-derived Project is always Strict (D30), so a Tool that evaluated the Agent's R code would be a shell by another name. The `fit-custom-model` Tool therefore parses the text with R's `parse()`, which builds a syntax tree without running anything, checks every node of the tree against an allow-list (assignments, arithmetic and comparison, `if`/`else`, the mathematical functions nlmixr2 supports, `d/dt()`, initial conditions, `ini()` entries with `fix()` and `label()`, nlmixr2's residual-error functions, numbers, and names of parameters, states and Dataset columns), and builds the model from the checked tree only. Anything else, including any other function call, `::`, `$`, backticks and strings, is refused with its line and the reason.

We chose an allow-list over asking the user to approve each Custom Model, because a person reviewing model code cannot reliably spot a harmful call, and over running R in a sandbox, because no sandbox works the same on macOS, Windows and Linux.

## Consequences

- Some valid nlmixr2 models are refused until their constructs are added to the allow-list; each addition is reviewed as a change to this rule, with a test.
- Custom Models still need no approval beyond what Permission Modes already ask; they are marked in the Model History and flagged in every report (D16).
- The same rule applies to any later Tool that accepts model text, such as published Models for Dose Individualization (milestone 5).
