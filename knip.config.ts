import type { KnipConfig } from "knip"

const config: KnipConfig = {
  // The package checks and benches import rolldown, valibot and typescript.
  entry: ["scripts/*.mjs"],
  project: ["src/**/*.ts", "scripts/*.mjs"],
  // The release workflow runs the changeset CLI through changesets/action.
  ignoreDependencies: ["@changesets/cli"],
}

export default config
