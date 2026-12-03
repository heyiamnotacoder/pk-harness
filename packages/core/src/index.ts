import packageJson from "../package.json" with { type: "json" };

/**
 * The pk-harness version recorded in every Run. All workspace packages are
 * released together at one version; @pkh/core's is the source of truth.
 */
export const pkhVersion: string = packageJson.version;
