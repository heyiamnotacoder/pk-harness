import packageJson from "../package.json" with { type: "json" };

/** The pk-harness version recorded in every Run. */
export const pkhVersion: string = packageJson.version;
