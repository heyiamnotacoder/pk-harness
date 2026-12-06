// Images in tool results (D34) through the session API: a Tool's plots reach a
// connection that accepts images for a public or simulated Dataset, never for
// a patient-derived one or a connection without image support, and the
// transcript keeps them by path.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createToolRegistry,
  createToolRunner,
  defineTool,
  initProject,
  tools as coreTools,
  type DatasetOrigin,
  type Project,
  type ToolRunner,
} from "@pkh/core";
import { afterEach, beforeEach, expect, test } from "vitest";
import { z } from "zod";
import { readTranscript, type TranscriptRecord } from "../../conversation/index.ts";
import { createPlaybooks } from "../../playbooks/index.ts";
import type { ToolResultsMessage, TurnRequest } from "../../providers/index.ts";
import { openSession } from "../index.ts";
import { answering, drain, scriptedConnection } from "./scripted.ts";

/** Stands in for a diagnostic plot's PNG. */
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** Draws two plots and lets the Agent see one of them. */
const plot = defineTool({
  name: "plot",
  description: "Draws plots of the Dataset.",
  version: "1.0.0",
  input: z.object({}).strict(),
  output: z.object({ shown: z.array(z.string()) }),
  execute: () =>
    Promise.resolve({
      output: { shown: ["vpc.png"] },
      summary: "Drew 2 plots",
      runFiles: [
        { name: "vpc.png", content: PNG },
        { name: "individual-fits.png", content: PNG },
      ],
    }),
  agentView: () => ({ plots: 2 }),
  agentImages: ({ shown }) => shown,
});

// import-dataset runs in TypeScript, so these Tools need no R.
const tools = createToolRegistry([...coreTools.list(), plot]);

let project: Project;
let runner: ToolRunner;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-images-")));
  runner = createToolRunner({
    tools,
    pkhVersion: "0.0.0-test",
    rSession: () => {
      throw new Error("These Tools do not use R.");
    },
  });
});
afterEach(async () => {
  await runner.close();
});

async function importDataset(origin: DatasetOrigin) {
  const file = join(await mkdtemp(join(tmpdir(), "pkh-images-src-")), "levels.csv");
  await writeFile(file, "ID,TIME,DV,AMT,EVID\n1,0,.,100,1\n1,1,5.2,0,0\n1,4,2.1,0,0\n");
  const run = await runner.run(project, "import-dataset", {
    file,
    origin,
    units: { TIME: "h", DV: "mg/L", AMT: "mg" },
  });
  expect(run.status, run.error?.message).toBe("succeeded");
}

/** Has the Agent call `plot` once and returns the tool results its next request held. */
async function plotResults(imagesInToolResults: boolean) {
  const connection = scriptedConnection(
    [{ toolCalls: [{ name: "plot", input: {} }] }, { text: "Done." }],
    { imagesInToolResults },
  );
  const session = openSession({
    project,
    connection,
    runner,
    tools,
    playbooks: createPlaybooks([]),
  });
  // A patient-derived Dataset holds the session in Strict mode, which asks first.
  await drain(session, "Plot it.", answering(session, "allow"));
  await session.close();
  return { results: toolResults(connection.requests[1]), transcriptId: session.transcriptId };
}

function toolResults(request: TurnRequest | undefined): ToolResultsMessage {
  const last = request?.messages.at(-1);
  if (last?.role !== "tool_results") throw new Error("The request does not end with tool results.");
  return last;
}

test.each<DatasetOrigin>(["public", "simulated"])(
  "for a %s Dataset, the plots the Tool lets the Agent see go with its result",
  async (origin) => {
    await importDataset(origin);
    const { results } = await plotResults(true);
    expect(results.results[0]?.images).toEqual([
      {
        path: "runs/0002/vpc.png",
        mediaType: "image/png",
        data: Buffer.from(PNG).toString("base64"),
      },
    ]);
    expect(results.results[0]?.content).not.toContain(Buffer.from(PNG).toString("base64"));
  },
);

test("for a patient-derived Dataset, no plot is sent", async () => {
  await importDataset("patient-derived");
  const { results } = await plotResults(true);
  expect(results.results[0]?.images).toBeUndefined();
  expect(results.results[0]?.isError).toBe(false);
});

test("a connection without image support is sent no plot", async () => {
  await importDataset("public");
  const { results } = await plotResults(false);
  expect(results.results[0]?.images).toBeUndefined();
});

test("the transcript keeps an image by its path, and a resumed session sends it no more", async () => {
  await importDataset("simulated");
  const { transcriptId } = await plotResults(true);
  const text = await project.readText(`transcripts/${transcriptId}.jsonl`);
  expect(text).not.toContain(Buffer.from(PNG).toString("base64"));
  const saved = text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as TranscriptRecord)
    .flatMap((record) =>
      record.type === "message" && record.message.role === "tool_results"
        ? record.message.results
        : [],
    );
  expect(saved).toMatchObject([{ images: [{ path: "runs/0002/vpc.png" }] }]);

  const resumed = await readTranscript(project, transcriptId);
  const results = resumed.messages.flatMap((message) =>
    message.role === "tool_results" ? message.results : [],
  );
  expect(results).toHaveLength(1);
  expect(results[0]?.images).toBeUndefined();
  expect(results[0]?.content).toMatch(/Shown as images then, not again: runs\/0002\/vpc\.png\)$/);
});
