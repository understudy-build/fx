import type {
  Completed as OperationCompleted,
  Event as OperationEvent,
  Observer as OperationObserver,
} from "../operation/operation.ts"
import type { Fields, Level, Logger } from "./log.ts"

export const operationLogObserver = (logger: Logger): OperationObserver => ({
  observe: (operationEvent) => {
    logger.log({
      timestamp: operationEvent.timestamp,
      level: operationEvent._tag === "Started" ? "debug" : operationLevel(operationEvent),
      message: operationEvent._tag === "Started" ? "fx.operation.started" : "fx.operation.completed",
      fields: operationFields(operationEvent),
      timings: operationEvent.timings,
      trace: operationEvent.trace,
      fiberId: operationEvent.fiberId,
    })
  },
})

const operationLevel = (event: OperationCompleted): Level => {
  if (event.exit._tag === "Ok" || event.exit._tag === "Err") return "info"
  return event.exit._tag === "Defect" ? "error" : "warn"
}

const operationFields = (event: OperationEvent): Fields => {
  const fields: Fields = {
    ...event.fields,
    "operation.name": event.operation,
    "operation.kind": event.kind,
  }
  if (event._tag === "Started") return fields

  fields["operation.outcome"] = event.exit._tag
  fields["operation.duration_ms"] = event.durationMs
  if (event.exit._tag === "Err") fields["operation.error"] = event.exit.error
  if (event.exit._tag === "Defect") fields["operation.defect"] = event.exit.defect
  if (event.exit._tag === "Interrupted") fields["operation.interrupted_fiber_id"] = event.exit.fiberId
  return fields
}
