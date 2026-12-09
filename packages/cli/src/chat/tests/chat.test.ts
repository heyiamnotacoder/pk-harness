// The terminal chat rendered with Ink's test renderer over a scripted session:
// what the user sees, and what their keys send back to the session.
import { createElement } from "react";
import { cleanup, render } from "ink-testing-library";
import { afterEach, describe, expect, test } from "vitest";
import { Chat, type ChatProps } from "../index.ts";
import { INFO, play, ScriptedSession } from "./scripted-session.ts";

afterEach(cleanup);

const ENTER = "\r";
const TAB = "\t";
const ESCAPE = "\u001B";

function open(session: ScriptedSession, props: Partial<ChatProps> = {}) {
  const chat = render(
    createElement(Chat, { session, connection: INFO, projectRoot: "/study/theo", ...props }),
  );
  const screen = () => chat.lastFrame() ?? "";
  return {
    screen,
    /** Type text, a character at a time like a person, then press `keys` faster than a render. */
    type: async (text: string, ...keys: string[]) => {
      for (const character of text) {
        chat.stdin.write(character);
        await tick();
      }
      for (const key of keys) chat.stdin.write(key);
      await tick();
    },
    /** Wait until the screen shows `text`. */
    shows: async (text: string | RegExp) => {
      await until(() => (typeof text === "string" ? screen().includes(text) : text.test(screen())));
    },
  };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

async function until(condition: () => boolean, timeout = 2000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error("Timed out waiting for the screen.");
    await tick();
  }
}

/** A promise the test resolves when it wants the script to go on. */
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

describe("the chat", () => {
  test("shows the language model and the Project, and warns about a weak one without a price", async () => {
    const { shows, screen } = open(new ScriptedSession([]), {
      connection: {
        ...INFO,
        service: "ollama",
        languageModel: "qwen3:8b",
        toolUse: "weak",
        price: null,
      },
    });
    await shows("qwen3:8b");
    expect(screen()).toContain("/study/theo");
    expect(screen()).toMatch(/weak at tool use/);
    expect(screen()).toMatch(/price .* unknown/i);
  });

  test("streams the Agent's answer as it arrives, then shows tokens and cost", async () => {
    const more = gate();
    const session = new ScriptedSession([
      async function* () {
        yield { type: "text", text: "The median Cmax " };
        await more.opened;
        yield { type: "text", text: "is 8.6 mg/L." };
        yield {
          type: "usage",
          request: { inputTokens: 1200, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0 },
          total: {
            tokens: {
              inputTokens: 1200,
              outputTokens: 80,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
            cost: 0.0064,
          },
        };
        yield { type: "turn_end", reason: "end" };
      },
    ]);
    const chat = open(session);

    await chat.type("What is the median Cmax?", ENTER, ENTER);
    expect(session.sent).toEqual(["What is the median Cmax?"]);
    await chat.shows("The median Cmax");
    expect(chat.screen()).not.toContain("8.6 mg/L");
    expect(chat.screen()).toContain("What is the median Cmax?");

    more.open();
    await chat.shows("The median Cmax is 8.6 mg/L.");
    await chat.shows(/1,200 in · 80 out · \$0\.0064/);
  });

  test("shows each Tool call with its input and the Run it produced", async () => {
    const finish = gate();
    const session = new ScriptedSession([
      async function* () {
        yield {
          type: "tool_call_started",
          callId: "c1",
          name: "nca",
          input: { route: "iv-bolus" },
        };
        await finish.opened;
        yield {
          type: "tool_call_finished",
          callId: "c1",
          name: "nca",
          outcome: {
            kind: "run",
            runId: "0002",
            status: "succeeded",
            summary: "NCA of 12 subjects",
          },
        };
        yield { type: "text", text: "Done." };
        yield { type: "turn_end", reason: "end" };
      },
    ]);
    const chat = open(session);

    await chat.type("Run NCA", ENTER);
    await chat.shows('nca {"route":"iv-bolus"}');
    expect(chat.screen()).toMatch(/running/i);

    finish.open();
    await chat.shows("Run 0002 succeeded: NCA of 12 subjects");
    await chat.shows("Done.");
  });

  test("shows a Tool's preview in the approval, in the words the caller gives it", async () => {
    const preview = { ready: true, changes: [{ column: "Hosp No", action: "dropped" }] };
    const session = new ScriptedSession([
      async function* (self) {
        yield { type: "tool_call_started", callId: "c1", name: "import-dataset", input: {} };
        yield {
          type: "approval_requested",
          id: "approval-1",
          request: {
            kind: "action",
            action: { kind: "tool", name: "import-dataset", confirmation: "destructive" },
            reason: "It replaces the Dataset.",
            preview,
          },
        };
        await self.next();
        yield { type: "turn_end", reason: "end" };
      },
    ]);
    const described: unknown[] = [];
    const chat = open(session, {
      describePreview: (tool, shown) => {
        described.push([tool, shown]);
        return "De-identification preview: Hosp No is dropped.";
      },
    });

    await chat.type("Import it", ENTER);
    await chat.shows("De-identification preview: Hosp No is dropped.");
    expect(described).toContainEqual(["import-dataset", preview]);
    await chat.type("", "y");
    expect(session.answers).toEqual([{ id: "approval-1", answer: { type: "allow" } }]);
  });

  test("shows a preview nobody describes as its data", async () => {
    const session = new ScriptedSession([
      async function* (self) {
        yield {
          type: "approval_requested",
          id: "approval-1",
          request: {
            kind: "action",
            action: { kind: "tool", name: "forget", confirmation: "destructive" },
            reason: "It forgets earlier work.",
            preview: { runs: 3 },
          },
        };
        await self.next();
        yield { type: "turn_end", reason: "end" };
      },
    ]);
    const chat = open(session);

    await chat.type("Forget", ENTER);
    await chat.shows('"runs": 3');
  });

  test("asks before an action and sends the user's key as the answer", async () => {
    const session = new ScriptedSession([
      async function* (self) {
        yield { type: "tool_call_started", callId: "c1", name: "nca", input: {} };
        yield {
          type: "approval_requested",
          id: "approval-1",
          request: {
            kind: "action",
            action: { kind: "tool", name: "nca", confirmation: "destructive" },
            reason: "It rewrites results.",
          },
        };
        await self.next();
        yield {
          type: "tool_call_finished",
          callId: "c1",
          name: "nca",
          outcome: { kind: "not_run", reason: "declined", message: "The user declined this call." },
        };
        yield { type: "turn_end", reason: "end" };
      },
    ]);
    const chat = open(session);

    await chat.type("Run NCA", ENTER);
    await chat.shows("It rewrites results.");
    await chat.type("", "n", "n");
    expect(session.answers).toEqual([{ id: "approval-1", answer: { type: "deny" } }]);
    await chat.shows("Not run (declined): The user declined this call.");
  });

  test("asks for a new spending limit when the next request would go over it", async () => {
    const session = new ScriptedSession(
      [
        async function* (self) {
          yield {
            type: "approval_requested",
            id: "approval-1",
            request: { kind: "spending_limit", spent: 0.98, limit: 1, nextRequestEstimate: 0.05 },
          };
          await self.next();
          self.spendingLimit = 3;
          yield { type: "text", text: "Going on." };
          yield { type: "turn_end", reason: "end" };
        },
      ],
      1,
    );
    const chat = open(session);
    await chat.shows("limit $1.00");

    await chat.type("Fit it", ENTER);
    await chat.shows("$0.98 spent of your $1.00 limit");
    await chat.type("3", ENTER);

    expect(session.answers).toEqual([
      { id: "approval-1", answer: { type: "raise_limit", limit: 3 } },
    ]);
    await chat.shows("Going on.");
    await chat.shows("limit $3.00");
  });

  test("cancels the running turn with Esc", async () => {
    const session = new ScriptedSession([
      async function* (self) {
        yield { type: "tool_call_started", callId: "c1", name: "long-fit", input: {} };
        await self.next();
        yield {
          type: "tool_call_finished",
          callId: "c1",
          name: "long-fit",
          outcome: { kind: "not_run", reason: "cancelled", message: "Cancelled." },
        };
        yield { type: "turn_end", reason: "cancelled" };
      },
      play([
        { type: "text", text: "Ready again." },
        { type: "turn_end", reason: "end" },
      ]),
    ]);
    const chat = open(session);

    await chat.type("Fit", ENTER);
    await chat.shows("long-fit");
    await chat.type("", ESCAPE);
    await chat.shows(/cancelled/i);
    expect(session.cancels).toBe(1);

    await chat.type("Hello", ENTER);
    await chat.shows("Ready again.");
  });

  test("marks each number that does not trace, in the text it was written in", async () => {
    // The turn's text is "Before 42.5. " then "Cmax 8.6, mean 9.1 mg/L."
    const session = new ScriptedSession([
      play([
        { type: "text", text: "Before 42.5. " },
        { type: "tool_call_started", callId: "c1", name: "nca", input: {} },
        {
          type: "tool_call_finished",
          callId: "c1",
          name: "nca",
          outcome: { kind: "run", runId: "0002", status: "succeeded", summary: "NCA" },
        },
        { type: "text", text: "Cmax 8.6, " },
        { type: "text", text: "mean 9.1 mg/L." },
        {
          type: "misbehaviour",
          misbehaviour: { kind: "untraced_number", text: "42.5", value: 42.5, start: 7, end: 11 },
        },
        {
          type: "misbehaviour",
          misbehaviour: { kind: "untraced_number", text: "9.1", value: 9.1, start: 28, end: 31 },
        },
        { type: "turn_end", reason: "end" },
      ]),
    ]);
    const chat = open(session);

    await chat.type("NCA?", ENTER);
    await chat.shows(/Not traced/);
    expect(chat.screen()).toContain("Before 42.5†.");
    expect(chat.screen()).toContain("Cmax 8.6, mean 9.1† mg/L.");
    expect(chat.screen()).toMatch(/† Not traced: 42\.5 and 9\.1/);
  });

  test("warns when a shell command names the Dataset file", async () => {
    const command = "cat dataset/dataset.csv";
    const session = new ScriptedSession([
      play([
        { type: "misbehaviour", misbehaviour: { kind: "shell_command", command } },
        {
          type: "misbehaviour",
          misbehaviour: { kind: "dataset_read", command, file: "dataset/dataset.csv" },
        },
        { type: "turn_end", reason: "end" },
      ]),
    ]);
    const chat = open(session);

    await chat.type("Show me", ENTER);
    await chat.shows(/names the Dataset file dataset\/dataset\.csv/);
  });

  test("says when earlier turns were replaced by a summary of the Project's records", async () => {
    const session = new ScriptedSession([
      play([
        {
          type: "compacted",
          replacedMessages: 12,
          contextTokens: 850_000,
          contextWindow: 1_000_000,
        },
        { type: "text", text: "Picking up from the Project State." },
        { type: "turn_end", reason: "end" },
      ]),
    ]);
    const chat = open(session);

    await chat.type("Where are we?", ENTER);
    await chat.shows("Earlier turns were replaced");
  });
});

describe("Permission Modes", () => {
  test("Tab switches between Strict and Open mode, and the status line shows which", async () => {
    const session = new ScriptedSession([]);
    const chat = open(session);
    await chat.shows("Strict mode ·");

    await chat.type("", TAB);
    await chat.shows("Open mode ·");
    expect(session.mode).toBe("open");
    expect(chat.screen()).toMatch(/may also run shell commands/);

    await chat.type("", TAB);
    await chat.shows("Strict mode ·");
    expect(session.mode).toBe("strict");
  });

  test("a patient-derived Project stays in Strict mode, and the chat says why", async () => {
    const session = new ScriptedSession([]);
    session.lockReason =
      "This Project's Dataset is patient-derived, so the session stays in Strict mode.";
    const chat = open(session);

    await chat.type("", TAB);
    await chat.shows("Dataset is patient-derived");
    expect(chat.screen()).toContain("Strict mode ·");
    expect(session.mode).toBe("strict");
  });

  test("a lock during a turn shows its reason and the mode becomes Strict", async () => {
    const session = new ScriptedSession([
      play([
        {
          type: "mode_changed",
          mode: "strict",
          cause: "dataset_lock",
          reason: "The Dataset you just imported is patient-derived.",
        },
        { type: "turn_end", reason: "end" },
      ]),
    ]);
    const chat = open(session);
    await chat.type("", TAB);
    await chat.shows("Open mode ·");

    await chat.type("Import it", ENTER);
    await chat.shows("The Dataset you just imported is patient-derived.");
    await chat.shows("Strict mode ·");
  });

  test("a shell command shows the command before approval and its exit code and output after", async () => {
    const session = new ScriptedSession([
      async function* (self) {
        yield {
          type: "tool_call_started",
          callId: "c1",
          name: "run_shell",
          input: { command: "ls" },
        };
        yield {
          type: "approval_requested",
          id: "approval-1",
          request: {
            kind: "action",
            action: { kind: "harness_action", name: "run_shell", command: "ls" },
            reason: "Its output goes back to the Agent.",
          },
        };
        await self.next();
        yield {
          type: "tool_call_finished",
          callId: "c1",
          name: "run_shell",
          outcome: {
            kind: "shell",
            command: "ls",
            exitCode: 0,
            stdout: "dataset\npkh-project.json\n",
            stderr: "",
          },
        };
        yield { type: "turn_end", reason: "end" };
      },
    ]);
    const chat = open(session);

    await chat.type("List the Project", ENTER);
    await chat.shows("Run this shell command?");
    expect(chat.screen()).toContain("$ ls");
    await chat.type("", "y");
    expect(session.answers).toEqual([{ id: "approval-1", answer: { type: "allow" } }]);
    await chat.shows("Exit code 0");
    expect(chat.screen()).toContain("pkh-project.json");
  });
});
