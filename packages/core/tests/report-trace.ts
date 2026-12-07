// The trace test shared by the report tests (D21): every value an HTML report
// shows is marked with the Run record and JSON pointer it came from; each must
// be that value, and no other text of the report may hold a digit.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import type { Project } from "@pkh/core";

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' };
const unescape = (text: string) => text.replace(/&(amp|lt|gt|quot);/g, (e) => ENTITIES[e] ?? e);

/** The value a JSON pointer names in a Run record. */
function at(record: unknown, pointer: string): unknown {
  return pointer
    .split("/")
    .slice(1)
    .map((step) => step.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce<unknown>((value, step) => (value as Record<string, unknown>)[step], record);
}

const SPAN =
  /<span class="ref" data-run="(\d+)" data-path="([^"]*)"( data-show="key")? title="[^"]*">([^<]*)<\/span>/g;

/**
 * Check every value of an HTML report against the Run records on disk, and
 * that no text outside them holds a digit. Returns the Runs it traced to and
 * how many values it checked.
 */
export async function traceReport(
  project: Project,
  html: string,
): Promise<{ runs: string[]; values: number }> {
  const spans = [...html.matchAll(SPAN)];
  const records = new Map<string, unknown>();
  for (const [, run = "", pointer = "", key, escaped = ""] of spans) {
    const text = unescape(escaped);
    if (!records.has(run)) {
      const path = join(project.root, `runs/${run}/run.json`);
      records.set(run, JSON.parse(await readFile(path, "utf8")) as unknown);
    }
    const value = at(records.get(run), unescape(pointer));
    const where = `Run ${run} ${pointer}`;
    if (key !== undefined) {
      expect(value, where).not.toBeUndefined();
      expect(unescape(pointer).split("/").at(-1), where).toBe(text);
    } else if (value === null) {
      expect(text, where).toBe("NC");
    } else if (typeof value === "boolean") {
      expect(text, where).toBe(value ? "yes" : "no");
    } else if (typeof value === "number") {
      expect(Math.abs(Number(text) - value), where).toBeLessThanOrEqual(5e-4 * Math.abs(value));
    } else {
      expect(text, where).toBe(value);
    }
  }
  const rest = html
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(SPAN, "")
    .replace(/<[^>]*>/g, "");
  expect(rest).not.toMatch(/[0-9]/);
  return { runs: [...records.keys()].sort(), values: spans.length };
}
