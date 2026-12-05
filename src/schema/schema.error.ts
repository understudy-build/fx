import { TaggedError } from "../data/data.tagged-error.ts"
import type { Issue } from "./schema.issue.ts"

/** The schema rejected the value. `issues` lists every reason, each with its path. */
export class SchemaError extends TaggedError("SchemaError")<{ readonly issues: ReadonlyArray<Issue> }> {}
