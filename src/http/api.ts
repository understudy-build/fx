/**
 * Endpoint contracts that one module shares between the server, a derived
 * client and an OpenAPI document.
 *
 * @module
 */
/* oxlint-disable no-barrel-file -- The Api namespace is the public surface of endpoint contracts. */
export { delete, get, patch, post, put } from "./api.endpoint.ts"
export type { Endpoint, Failure, Listed, ListedErrors, Parts, Spec, Success } from "./api.endpoint.ts"
export { call } from "./api.call.ts"
export type { Request } from "./api.call.ts"
export { implement } from "./api.implement.ts"
export { openapi } from "./api.openapi.ts"
export type { Document, Info, Operation, Options } from "./api.openapi.ts"
