/**
 * Serve HTTP from `Fx` workflows: the request as a service, decoders you
 * yield, route values, error mapping at the edge, and a fetch handler.
 *
 * @module
 */
/* oxlint-disable no-barrel-file -- The Server namespace is the public surface of the http server. */
export { cors } from "./server.cors.ts"
export type { Cors, Origin } from "./server.cors.ts"
export {
  InvalidRequest,
  MethodNotAllowed,
  PayloadTooLarge,
  RouteNotFound,
  UnsupportedMediaType,
  response,
} from "./server.failures.ts"
export type { Answered, Part } from "./server.failures.ts"
export { handler } from "./server.handler.ts"
export { body, headers, params, query, Request, text } from "./server.request.ts"
export type { Key } from "./server.request.ts"
export { respond } from "./server.respond.ts"
export type { Handlers } from "./server.respond.ts"
export { empty, json, redirect } from "./server.response.ts"
export type { Init } from "./server.response.ts"
export { delete, get, patch, post, prefix, put, use } from "./server.route.ts"
export type { Contract, Entry, Method, Names, Params, Route } from "./server.route.ts"
export { router } from "./server.router.ts"
export type { RouterError, RouterRequirements } from "./server.router.ts"
