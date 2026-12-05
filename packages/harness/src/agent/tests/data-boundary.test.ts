// The data boundary (ADR-0002) on a failed import: the Agent is sent the
// failed Run's error message, and Tools must not quote the file in it. Checked
// on the requests the provider connection received.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRunner, initProject, tools, type Project, type ToolRunner } from "@pkh/core";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createPlaybooks } from "../../playbooks/index.ts";
import { openSession } from "../index.ts";
import { answering, drain, scriptedConnection } from "./scripted.ts";

/** Invented; it must never reach the provider. */
const IDENTIFIER = "MRN 4815162342";

let project: Project;
let runner: ToolRunner;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-boundary-")));
  // import-dataset runs in TypeScript: R must not start.
  runner = createToolRunner({
    tools,
    pkhVersion: "0.0.0-test",
    rSession: () => {
      throw new Error("import-dataset does not use R.");
    },
  });
});
afterEach(async () => {
  await runner.close();
});

const files = {
  // A value column holding an Identifier instead of a number.
  "an Identifier in a value column": `ID,TIME,DV,AMT,EVID
1,0,.,100,1
1,1,${IDENTIFIER},0,0
`,
  // A column of Identifiers the user has not decided on, which blocks the import.
  "an undecided Identifier column": `ID,TIME,DV,AMT,EVID,HOSPITAL_NO
1,0,.,100,1,${IDENTIFIER}
1,1,5.2,0,0,${IDENTIFIER}
`,
};

test.each(Object.entries(files))(
  "a failed import of a file with %s does not send the Identifier to the provider",
  async (_case, csv) => {
    const file = join(await mkdtemp(join(tmpdir(), "pkh-boundary-src-")), "levels.csv");
    await writeFile(file, csv);
    const connection = scriptedConnection([
      {
        toolCalls: [
          {
            name: "import-dataset",
            input: {
              file,
              origin: "patient-derived",
              units: { TIME: "h", DV: "mg/L", AMT: "mg" },
            },
          },
        ],
      },
      { text: "The import failed." },
    ]);
    const session = openSession({
      project,
      connection,
      runner,
      tools,
      playbooks: createPlaybooks([]),
    });

    // Importing replaces the Project's Dataset, so the user confirms it.
    const events = await drain(session, "Import my file.", answering(session, "allow"));

    const finished = events.find((event) => event.type === "tool_call_finished");
    expect(finished?.outcome).toMatchObject({ kind: "run", status: "failed" });
    const result = connection.requests[1]?.messages.at(-1);
    expect(result?.role === "tool_results" && result.results[0]?.isError).toBe(true);
    expect(JSON.stringify(connection.requests)).not.toContain("4815162342");
  },
);
