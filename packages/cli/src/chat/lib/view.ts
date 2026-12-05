// How the chat looks. Plain functions of what to show; no state, no keys.
// Written with createElement rather than JSX, so Node runs the source as is.
import { createElement as h, type ReactElement } from "react";
import { Box, Text } from "ink";
import type { ConnectionInfo, PermissionMode, SessionUsage } from "@pkh/harness";
import type { Entry, Mark, OpenApproval } from "./state.ts";

export function Header({
  connection,
  projectRoot,
}: {
  readonly connection: ConnectionInfo;
  readonly projectRoot: string;
}): ReactElement {
  const { languageModel, service, toolUse, price } = connection;
  return h(
    Box,
    { flexDirection: "column", marginBottom: 1 },
    h(Text, null, h(Text, { bold: true }, "pk-harness"), ` · ${languageModel} (${service})`),
    h(Text, { dimColor: true }, projectRoot),
    price === null
      ? null
      : h(
          Text,
          { dimColor: true },
          `${dollars(price.input)} in · ${dollars(price.output)} out per million tokens`,
        ),
    toolUse === "weak"
      ? h(
          Text,
          { color: "yellow" },
          `${languageModel} is weak at tool use: expect some invalid Tool calls.`,
        )
      : null,
    price === null
      ? h(
          Text,
          { color: "yellow" },
          `The price of ${languageModel} is unknown, so only tokens are counted. Add it to your pk-harness settings to see costs.`,
        )
      : null,
    h(
      Text,
      { dimColor: true },
      "Enter sends · Esc cancels a turn · Tab switches Strict and Open mode · /exit or Ctrl+C leaves",
    ),
  );
}

export function EntryView({ entry }: { readonly entry: Entry }): ReactElement {
  switch (entry.kind) {
    case "user":
      return h(
        Box,
        { marginTop: 1 },
        h(Text, { color: "cyan", bold: true }, "› "),
        h(Text, { bold: true }, entry.text),
      );
    case "agent":
      return h(Box, { marginTop: 1 }, h(Text, null, ...markedText(entry.text, entry.untraced)));
    case "untraced":
      return h(Box, { marginTop: 1 }, h(Text, { color: "yellow" }, untracedNote(entry.numbers)));
    case "tool":
      return h(
        Box,
        { flexDirection: "column", marginTop: 1 },
        h(
          Text,
          null,
          h(Text, { color: "magenta" }, "● "),
          `${entry.name} ${showInput(entry.input)}`,
        ),
        h(Box, { marginLeft: 2 }, outcomeLine(entry)),
      );
    case "notice":
      return h(Box, { marginTop: 1 }, h(Text, { color: NOTICE_COLOURS[entry.tone] }, entry.text));
  }
}

/** The marker after each untraced number, so it shows without colour too. */
const UNTRACED_MARKER = "†";

/** Text with each marked span underlined in yellow and followed by the marker. */
function markedText(text: string, marks: readonly Mark[] = []): (string | ReactElement)[] {
  const parts: (string | ReactElement)[] = [];
  let at = 0;
  for (const [index, mark] of [...marks].sort((a, b) => a.start - b.start).entries()) {
    parts.push(
      text.slice(at, mark.start),
      h(
        Text,
        { key: index, color: "yellow", underline: true },
        text.slice(mark.start, mark.end),
        UNTRACED_MARKER,
      ),
    );
    at = mark.end;
  }
  parts.push(text.slice(at));
  return parts;
}

function untracedNote(numbers: readonly string[]): string {
  const list =
    numbers.length === 1
      ? (numbers[0] ?? "")
      : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1) ?? ""}`;
  const verb = numbers.length === 1 ? "does" : "do";
  const pronoun = numbers.length === 1 ? "it" : "them";
  return `${UNTRACED_MARKER} Not traced: ${list} ${verb} not match any Tool result, Tool input or message of yours. The Agent may have calculated or invented ${pronoun}: check before relying on ${pronoun}.`;
}

const NOTICE_COLOURS = { info: "gray", warning: "yellow", error: "red" } as const;

function outcomeLine(entry: Extract<Entry, { kind: "tool" }>): ReactElement {
  const { outcome } = entry;
  if (outcome === undefined) return h(Text, { dimColor: true }, "└ running…");
  if (outcome.kind === "run") {
    return h(
      Text,
      { color: outcome.status === "succeeded" ? "green" : "red" },
      `└ Run ${outcome.runId} ${outcome.status}: ${outcome.summary}`,
    );
  }
  if (outcome.kind === "playbook") {
    return h(Text, { dimColor: true }, `└ Read Playbook ${outcome.name} ${outcome.version}`);
  }
  if (outcome.kind === "shell") {
    const output = lastLines(`${outcome.stdout}${outcome.stderr}`, SHELL_OUTPUT_LINES);
    return h(
      Box,
      { flexDirection: "column" },
      h(
        Text,
        { color: outcome.exitCode === 0 ? "green" : "red" },
        outcome.exitCode === null ? "└ Stopped" : `└ Exit code ${String(outcome.exitCode)}`,
      ),
      output === "" ? null : h(Box, { marginLeft: 2 }, h(Text, { dimColor: true }, output)),
    );
  }
  return h(Text, { color: "yellow" }, `└ Not run (${outcome.reason}): ${outcome.message}`);
}

/** How much of a shell command's output the chat shows; the Agent gets more. */
const SHELL_OUTPUT_LINES = 5;

function lastLines(text: string, count: number): string {
  return text.trimEnd().split("\n").slice(-count).join("\n");
}

const MAX_INPUT_LENGTH = 160;

/** A Tool call's arguments on one line. */
function showInput(input: unknown): string {
  if (input === undefined) return "(arguments that are not valid JSON)";
  const text = JSON.stringify(input);
  return text.length > MAX_INPUT_LENGTH ? `${text.slice(0, MAX_INPUT_LENGTH - 1)}…` : text;
}

export function ApprovalPrompt({
  approval,
  limitDraft,
  describePreview,
}: {
  readonly approval: OpenApproval;
  readonly limitDraft: string;
  readonly describePreview?: (tool: string, preview: unknown) => string | undefined;
}): ReactElement {
  const { request } = approval;
  const box = {
    borderStyle: "round",
    borderColor: "yellow",
    flexDirection: "column",
    paddingX: 1,
  } as const;
  if (request.kind === "action") {
    const { action } = request;
    const what =
      action.kind === "tool"
        ? `Allow the Tool ${action.name}?`
        : action.name === "run_shell"
          ? "Run this shell command?"
          : `Allow ${action.name}?`;
    return h(
      Box,
      box,
      h(Text, { bold: true }, what),
      action.kind === "harness_action" && action.name === "run_shell"
        ? h(Text, { color: "cyan" }, `$ ${action.command}`)
        : null,
      action.kind === "tool" && request.preview !== undefined
        ? h(
            Text,
            null,
            describePreview?.(action.name, request.preview) ??
              JSON.stringify(request.preview, null, 2),
          )
        : null,
      h(Text, null, request.reason),
      h(Text, { dimColor: true }, "y allows · n denies · Esc cancels the turn"),
    );
  }
  return h(
    Box,
    box,
    h(
      Text,
      { bold: true },
      `The next request would go over your spending limit: ${dollars(request.spent)} spent of your ${dollars(request.limit)} limit, and the next request costs about ${dollars(request.nextRequestEstimate)}.`,
    ),
    h(Text, null, "New limit in US dollars: ", h(Text, { color: "cyan" }, limitDraft), "▌"),
    h(Text, { dimColor: true }, "Enter raises the limit · Esc stops here"),
  );
}

export function InputLine({
  draft,
  running,
}: {
  readonly draft: string;
  readonly running: boolean;
}): ReactElement {
  return h(
    Box,
    { marginTop: 1 },
    running
      ? h(Text, { dimColor: true }, "Working… Esc cancels")
      : h(Text, null, h(Text, { color: "cyan", bold: true }, "› "), draft, "▌"),
  );
}

export function StatusLine({
  usage,
  spendingLimit,
  priced,
  mode,
}: {
  readonly usage: SessionUsage;
  readonly spendingLimit: number | undefined;
  readonly priced: boolean;
  readonly mode: PermissionMode;
}): ReactElement {
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = usage.tokens;
  const parts = [
    mode === "strict" ? "Strict mode" : "Open mode",
    `${count(inputTokens + cacheReadTokens + cacheWriteTokens)} in · ${count(outputTokens)} out`,
    usage.cost === null || !priced ? "cost unknown" : dollars(usage.cost),
  ];
  if (spendingLimit !== undefined) parts.push(`limit ${dollars(spendingLimit)}`);
  return h(Text, { dimColor: true }, parts.join(" · "));
}

const counter = new Intl.NumberFormat("en-US");

function count(tokens: number): string {
  return counter.format(tokens);
}

/** US dollars: to the cent, or to four decimals below a cent, where one turn's cost often is. */
function dollars(amount: number): string {
  return `$${amount >= 0.01 || amount === 0 ? amount.toFixed(2) : amount.toFixed(4)}`;
}
