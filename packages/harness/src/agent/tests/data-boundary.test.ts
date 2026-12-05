// The data boundary (ADR-0002) on an import that cannot run: its preview shows
// what stops it, and the Agent is sent those reasons and the preview, which must
// not quote the file. Checked on the requests the provider connection received.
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
  "an import of a file with %s, blocked by its preview, does not send the Identifier to the provider",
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

    // Importing replaces the Project's Dataset, so the user would confirm it;
    // a call its preview blocks never reaches them.
    const events = await drain(session, "Import my file.", answering(session, "allow"));

    expect(events.filter((event) => event.type === "approval_requested")).toEqual([]);
    const finished = events.find((event) => event.type === "tool_call_finished");
    expect(finished?.outcome).toMatchObject({ kind: "not_run", reason: "blocked" });
    const result = connection.requests[1]?.messages.at(-1);
    expect(result?.role === "tool_results" && result.results[0]?.isError).toBe(true);
    expect(JSON.stringify(connection.requests)).not.toContain("4815162342");
  },
);
