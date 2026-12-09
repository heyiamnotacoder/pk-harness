import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Where the published package is staged. */
export const STAGE = join(REPOSITORY_ROOT, "release", "pk-harness");
