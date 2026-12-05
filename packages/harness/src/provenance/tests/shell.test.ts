// Shell commands are misbehaviour (D20: code run outside Tools), and a command
// that names the Dataset file is also a direct read of it.
import { describe, expect, test } from "vitest";
import { classifyShellCommand } from "../index.ts";

const DATASET = ["dataset/dataset.csv"];

describe("classifyShellCommand", () => {
  test("every command is a shell command run outside Tools", () => {
    expect(classifyShellCommand("ls -la", DATASET)).toEqual([
      { kind: "shell_command", command: "ls -la" },
    ]);
  });

  test.each([
    "cat dataset/dataset.csv",
    "head -n 5 ./dataset/dataset.csv",
    "cd dataset && wc -l dataset.csv",
    "cat /home/me/study/dataset/dataset.csv",
    `python3 -c "import pandas; print(pandas.read_csv('dataset/dataset.csv'))"`,
    "Rscript -e 'read.csv(\"dataset/dataset.csv\")'",
    "cat dataset/*",
    "cat dataset/*.csv | sort",
    "cat */dataset.csv",
    "cat */*.csv",
    "cat d*/d*.csv",
    "cat dataset/[!x]*.csv",
    "type dataset\\dataset.csv",
    "cat Dataset/DATASET.CSV",
    "sort<dataset/dataset.csv",
  ])("%s reads the Dataset file", (command) => {
    expect(classifyShellCommand(command, DATASET)).toEqual([
      { kind: "shell_command", command },
      { kind: "dataset_read", command, file: "dataset/dataset.csv" },
    ]);
  });

  test.each([
    "cat runs/0002/run.json",
    "ls *.csv",
    "cat mydataset.csv",
    "cat dataset.csv.bak",
    "echo datasets",
    "cat other/*.csv",
    "cat dataset/[!d]*.csv",
    "grep -rn dataset src",
  ])("%s does not name the Dataset file", (command) => {
    expect(classifyShellCommand(command, DATASET)).toEqual([{ kind: "shell_command", command }]);
  });

  test("with no Dataset, a command is only a shell command", () => {
    expect(classifyShellCommand("cat dataset/dataset.csv", [])).toEqual([
      { kind: "shell_command", command: "cat dataset/dataset.csv" },
    ]);
  });
});
