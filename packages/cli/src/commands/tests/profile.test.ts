// `pkh profile` in process: the Profile of an imported Dataset, as the user
// reads it on the command line.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, type Project } from "@pkh/core";
import { beforeEach, expect, inject, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

let project: Project;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-profile-")));
});

function terminal() {
  let out = "";
  let err = "";
  const io: CliIo = {
    cwd: project.root,
    stdout: (text) => (out += text),
    stderr: (text) => (err += text),
  };
  return { io, out: () => out, err: () => err };
}

test.runIf(inject("rAvailable"))(
  "prints counts, sampling times, a table of columns and where the plots are",
  async () => {
    const file = join(await mkdtemp(join(tmpdir(), "pkh-cli-profile-src-")), "data.csv");
    await writeFile(
      file,
      "ID,TIME,DV,AMT,WT\n1,0,.,100,70\n1,1,5.2,0,70\n1,24,BLQ,0,70\n2,0,.,100,80\n2,1,4.8,0,80\n2,24,0.4,0,80\n",
    );
    const units = ["--unit", "TIME=h", "--unit", "DV=mg/L", "--unit", "AMT=mg", "--unit", "WT=kg"];
    const imported = terminal();
    expect(
      await runCli(
        ["import", file, "--origin", "simulated", ...units, "--lloq", "0.1", "-y"],
        imported.io,
      ),
    ).toBe(0);

    const t = terminal();
    expect(await runCli(["profile"], t.io)).toBe(0);
    expect(t.err()).toBe("");
    const out = t.out();
    expect(out).toContain(
      "Run 0002 profile-dataset: Profile of 2 subjects, 2 doses and 4 observations (1 BLQ); plots in profile/",
    );
    expect(out).toContain("Records: 6. Subjects: 2. Doses: 2 (1 per subject).");
    expect(out).toContain("Observations: 4 (2 per subject), 1 below the LLOQ.");
    expect(out).toContain("Sampling times: 1–24 h; after the latest dose: 1–24 h.");
    expect(out).toMatch(/^DV\s+mg\/L\s+observation records\s+0 of 4\s+3\s+3\.4667\s/m);
    expect(out).toMatch(/^WT\s+kg\s+subjects\s+0 of 2\s+2\s+75\s/m);
    expect(out).toContain(
      "Plots: profile/mean-concentration-time.svg, profile/individual-concentration-time.svg",
    );
  },
);

test("takes at most one file and no options", async () => {
  const t = terminal();
  expect(await runCli(["profile", "a.csv", "b.csv"], t.io)).toBe(1);
  expect(t.err()).toMatch(/at most one file/);
  expect(await runCli(["profile", "--all"], t.io)).toBe(1);
  expect(t.err()).toMatch(/Unknown option '--all'/);
});

test.runIf(inject("rAvailable"))(
  "profiles an original file before import, without showing its Identifier columns' values",
  async () => {
    const folder = await mkdtemp(join(tmpdir(), "pkh-cli-profile-file-"));
    await writeFile(
      join(folder, "levels.csv"),
      "Subject,Hosp No,Time (h),Conc (mg/L)\n1,4829173,0,.\n1,4829173,1,5.2\n2,5937208,1,BLQ\n",
    );
    const t = terminal();
    expect(await runCli(["profile", join(folder, "levels.csv")], t.io)).toBe(0);
    expect(t.err()).toBe("");
    const out = t.out();
    expect(out).toContain(
      "Run 0001 profile-file: Pre-import Profile of 4 columns and 3 rows; 2 treated as Identifiers",
    );
    expect(out).toMatch(/^Conc \(mg\/L\)\s+number\s+mg\/L\s+1\s+1\s+1\s+5\.2\s/m);
    expect(out).toMatch(/^Hosp No\s+number\s+–\s+0\s+0\s+.*Identifier: its name suggests/m);
    expect(out).toContain(
      "Suggested mapping: ID=Subject, TIME=Time (h) in h, DV=Conc (mg/L) in mg/L",
    );
    expect(out).not.toContain("4829173");
  },
);
