/** String formats shared by checks and the `date` schema. */
export const emailRegex = /^[\w+-]+(?:\.[\w+-]+)*@[\da-z]+(?:[.-][\da-z]+)*\.[a-z]{2,}$/iu
export const uuidRegex = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu
const dateRegex = /^(\d{4})-(\d{2})-(\d{2})$/u
const dateTimeRegex = /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|[+-](\d{2}):(\d{2}))$/u

/** A calendar date: `2024-02-30` fails because February has no 30th. */
export function isCalendarDate(value: string): boolean {
  const match = dateRegex.exec(value)
  if (match === null) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function isDateTime(value: string): boolean {
  const match = dateTimeRegex.exec(value)
  if (match === null || !isCalendarDate(match[1]!)) return false
  const [hours, minutes, seconds] = [Number(match[2]), Number(match[3]), Number(match[4])]
  const offsetHours = match[5] === undefined ? 0 : Number(match[5])
  const offsetMinutes = match[6] === undefined ? 0 : Number(match[6])
  return hours < 24 && minutes < 60 && seconds <= 60 && offsetHours < 24 && offsetMinutes < 60
}
