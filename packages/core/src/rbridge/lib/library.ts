import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** pk-harness's own folder for data or for caches, by platform convention. */
function userFolder(kind: "data" | "cache", env: NodeJS.ProcessEnv): string {
  const home = homedir();
  switch (process.platform) {
    case "darwin":
      return kind === "data"
        ? join(home, "Library", "Application Support", "pk-harness")
        : join(home, "Library", "Caches", "pk-harness");
    case "win32":
      // Windows keeps caches in the local application data folder too.
      return join(
        env.LOCALAPPDATA ?? join(home, "AppData", "Local"),
        "pk-harness",
        ...(kind === "cache" ? ["cache"] : []),
      );
    default:
      return kind === "data"
        ? join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "pk-harness")
        : join(env.XDG_CACHE_HOME ?? join(home, ".cache"), "pk-harness");
  }
}

/**
 * pk-harness keeps the R packages it pins in a library of its own, one folder
 * per R version (x.y), so that installing the pinned versions never changes
 * the packages the user's other R work relies on. `PKH_R_LIBRARY` overrides
 * the location.
 */
export function pkhRLibrary(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env.PKH_R_LIBRARY;
  if (chosen !== undefined && chosen !== "") return chosen;
  return join(userFolder("data", env), "R");
}

/**
 * Where rxode2 keeps the Models it compiles, so that fitting the same Model
 * again compiles nothing, across Projects and sessions: the user's cache
 * folder. `PKH_MODEL_CACHE` overrides the location.
 */
export function pkhModelCache(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env.PKH_MODEL_CACHE;
  if (chosen !== undefined && chosen !== "") return chosen;
  return join(userFolder("cache", env), "models");
}

/**
 * The environment R runs in for pk-harness: `env` with pk-harness's library
 * first among the user libraries (R expands `%v` to its own x.y version),
 * `PKH_R_LIBRARY` naming its root for scripts that install into it, and
 * `PKH_MODEL_CACHE` naming the compiled-Model cache (r/R/fit.R).
 */
export function withPkhRLibrary(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const root = pkhRLibrary(env);
  const own = join(root, "%v");
  const others = (env.R_LIBS_USER ?? "").split(delimiter).filter((p) => p !== "" && p !== own);
  return {
    ...env,
    PKH_R_LIBRARY: root,
    R_LIBS_USER: [own, ...others].join(delimiter),
    PKH_MODEL_CACHE: pkhModelCache(env),
  };
}
