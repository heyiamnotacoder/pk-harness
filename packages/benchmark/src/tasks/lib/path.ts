// Paths into a Run's output, such as `subjects[id=1].cmax`: dotted keys, where
// a key may pick the element of an array whose field equals a value.

/** One step of a path: a key, and optionally the array element to pick under it. */
interface Step {
  readonly key: string;
  readonly match?: { readonly field: string; readonly value: string };
}

const STEP = /^([A-Za-z_][\w-]*)(?:\[([A-Za-z_]\w*)=([^\]]+)\])?$/;

/** The path's steps, or `undefined` when it is not a valid path. */
export function parsePath(path: string): readonly Step[] | undefined {
  const steps: Step[] = [];
  for (const part of path.split(".")) {
    const found = STEP.exec(part);
    if (found === null) return undefined;
    const [, key = "", field, value] = found;
    steps.push(
      field === undefined || value === undefined ? { key } : { key, match: { field, value } },
    );
  }
  return steps;
}

/**
 * The value at `path` in `value`, or `undefined` when there is none. An array
 * step such as `subjects[id=1]` picks the first element whose `id`, written as
 * text, is `1`.
 */
export function valueAt(value: unknown, path: string): unknown {
  const steps = parsePath(path);
  if (steps === undefined) throw new Error(`"${path}" is not a valid result path.`);
  let current = value;
  for (const { key, match } of steps) {
    current = fieldOf(current, key);
    if (match !== undefined) {
      if (!Array.isArray(current)) return undefined;
      current = (current as unknown[]).find(
        (element) => String(fieldOf(element, match.field)) === match.value,
      );
    }
    if (current === undefined) return undefined;
  }
  return current;
}

function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}
