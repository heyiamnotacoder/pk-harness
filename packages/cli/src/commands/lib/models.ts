// `pkh models`, `pkh compare A B` and `pkh select MODEL`: the Model History,
// comparing two Models and choosing the Current Model (D14).
import { parseArgs } from "node:util";
import { openProject, readModelHistory, type ModelHistoryNode } from "@pkh/core";
import { show, table } from "./format.ts";
import type { CliIo } from "./io.ts";
import { report, withRunner } from "./run.ts";
import { UsageError } from "./usage.ts";

/** Each node of the tree with its depth, parents before their children. */
function flatten(
  nodes: readonly ModelHistoryNode[],
  depth = 0,
): { node: ModelHistoryNode; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flatten(node.children, depth + 1)]);
}

/** `pkh models`: the Model History as a tree, marking the Current Model. */
export async function listModels(args: readonly string[], io: CliIo): Promise<number> {
  parseArgs({ args: [...args], options: {} });
  const history = await readModelHistory(await openProject(io.cwd));
  if (history.models.length === 0) {
    io.stdout("This Project has no fitted Models yet.\n");
    return 0;
  }
  const current = history.current?.model;
  const rows = flatten(history.roots).map(({ node, depth }) => {
    const fitted = node.fittedModel;
    const marker = node.reference === current ? "* " : "  ";
    const name = `${marker}${"  ".repeat(depth)}${node.reference}`;
    if (fitted === null) return [name, `failed: ${node.error ?? ""}`, "", "", "", ""];
    const label = fitted.label ?? fitted.description;
    return [
      name,
      fitted.custom ? `${label} (Custom Model)` : label,
      show(fitted.objectiveFunction),
      show(fitted.aic),
      show(fitted.bic),
      String(fitted.estimatedParameters),
    ];
  });
  const notes = history.models
    .filter((node) => node.unknownBasis)
    .map(
      (node) =>
        `${node.reference} was derived from ${node.basedOn ?? "?"}, which is not a fitted Model of this Project.`,
    );
  io.stdout(
    [
      table(["Model", "Label", "OFV", "AIC", "BIC", "Estimated"], rows),
      "",
      current === undefined
        ? "No Current Model yet: choose one with `pkh select MODEL --reason TEXT`."
        : `* Current Model ${current}, chosen in Run ${history.current?.run ?? ""}: ${history.current?.reason ?? ""}`,
      ...notes,
      "",
    ].join("\n"),
  );
  return 0;
}

/** `pkh compare A B`. */
export async function compareModels(args: readonly string[], io: CliIo): Promise<number> {
  const { positionals } = parseArgs({ args: [...args], options: {}, allowPositionals: true });
  const [first, second, ...extra] = positionals;
  if (first === undefined || second === undefined || extra.length > 0) {
    throw new UsageError(
      "pkh compare takes two Models, such as `pkh compare 0004 0007`; `pkh models` lists them.",
    );
  }
  return report(
    await withRunner(io, (project, runner) =>
      runner.run(project, "compare-models", { first, second }),
    ),
    io,
  );
}

/** `pkh select MODEL --reason TEXT`: asks first, as the Agent must (D32), unless --yes. */
export async function selectModel(args: readonly string[], io: CliIo): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...args],
    options: { reason: { type: "string" }, yes: { type: "boolean", short: "y" } },
    allowPositionals: true,
  });
  const [model, ...extra] = positionals;
  if (model === undefined || extra.length > 0 || values.reason === undefined) {
    throw new UsageError(
      'pkh select takes one Model and why it is chosen, such as `pkh select 0007 --reason "Lowest OFV, good diagnostics"`.',
    );
  }
  if (values.yes !== true) {
    if (io.confirm === undefined) {
      throw new UsageError(
        "pkh select asks before it changes the Current Model; give --yes to choose it without asking.",
      );
    }
    if (!(await io.confirm(`Make Model ${model} the Current Model? [y/N] `))) {
      io.stdout("Nothing changed.\n");
      return 1;
    }
  }
  const input = { model, reason: values.reason };
  return report(
    await withRunner(io, (project, runner) => runner.run(project, "select-model", input)),
    io,
  );
}
