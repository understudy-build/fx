import {
  integerWording,
  isoDateTimeWording,
  isoDateWording,
  jsonWording,
  lengthWording,
  maxLengthWording,
  maxWording,
  minLengthWording,
  minWording,
  patternWording,
  urlWording,
  uuidWording,
  emailWording,
} from "./schema.checks.ts"
import { describe } from "./schema.issue.ts"
import type { Check, Issue } from "./schema.issue.ts"

const wordings: { readonly [K in Check["check"]]: (params: Extract<Check, { check: K }>["params"]) => string } = {
  minLength: minLengthWording,
  maxLength: maxLengthWording,
  length: lengthWording,
  pattern: patternWording,
  email: emailWording,
  url: urlWording,
  uuid: uuidWording,
  isoDate: isoDateWording,
  isoDateTime: isoDateTimeWording,
  min: minWording,
  max: maxWording,
  integer: integerWording,
  json: jsonWording,
}

// oxlint-disable-next-line no-unsafe-type-assertion -- check and params come from the same Check variant.
const wording = (issue: Check): string => (wordings[issue.check] as (params: Check["params"]) => string)(issue.params)

/** Describe an issue in English, including issues decoded from another process. Map issues yourself for other wording. */
export const message = (issue: Issue): string => describe(issue, (check) => `Expected ${wording(check)}`)
