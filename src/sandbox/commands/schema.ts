import * as valibot from 'valibot'
import { fail } from '../../errors.ts'

export const resultMaxLines = 50
export const maxCommandsPerTurn = 8

type CommandKind = 'rg' | 'readfile' | 'tree' | 'ls' | 'glob'

const commandKindSchema = valibot.picklist(['rg', 'readfile', 'tree', 'ls', 'glob'])
const commandPathSchema = valibot.pipe(valibot.string(), valibot.maxLength(1024))
const commandPatternSchema = valibot.pipe(valibot.string(), valibot.maxLength(512))
const positiveIntSchema = valibot.pipe(valibot.number(), valibot.safeInteger(), valibot.minValue(1))
const commandObjectSchema = valibot.record(valibot.string(), valibot.unknown())

export interface NormalizedCommand {
  op: CommandKind
  path?: string
  pattern?: string
  start?: number
  end?: number
  levels?: number
  include?: string[]
  exclude?: string[]
}

function isCommandKey(key: string): boolean {
  if (!key.startsWith('command')) return false
  const suffix = key.slice('command'.length)
  if (suffix.length === 0 || suffix.length > 2) return false
  const num = Number(suffix)
  return Number.isSafeInteger(num) && num >= 1 && num <= 19 && String(num) === suffix
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  return items.length > 0 ? items : undefined
}

function parseOptionalInt(value: unknown, max: number): number | undefined {
  if (value === undefined) return undefined
  const parsed = valibot.safeParse(positiveIntSchema, value)
  if (!parsed.success || parsed.output > max) fail('bounds', 'Invalid numeric command bound.')
  return parsed.output
}

function normalizeCommand(raw: unknown): NormalizedCommand {
  const objResult = valibot.safeParse(commandObjectSchema, raw)
  if (!objResult.success) fail('protocol', 'Invalid restricted_exec command object.')
  const obj = objResult.output

  const opResult = valibot.safeParse(commandKindSchema, obj.type ?? obj.op)
  if (!opResult.success) {
    fail('protocol', `Unsupported restricted_exec command op: ${String(obj.type ?? obj.op)}.`)
  }
  const op = opResult.output

  const rawPath = obj.file ?? obj.path
  const pathResult = rawPath === undefined ? undefined : valibot.safeParse(commandPathSchema, rawPath)
  if (pathResult !== undefined && !pathResult.success) fail('bounds', 'Invalid command path.')

  const patternResult = obj.pattern === undefined ? undefined : valibot.safeParse(commandPatternSchema, obj.pattern)
  if (obj.pattern !== undefined && typeof obj.pattern === 'string' && !patternResult?.success) {
    fail('bounds', 'Search pattern exceeds length limit.')
  }
  const pattern = patternResult?.success ? patternResult.output : undefined
  if (op === 'rg' && (pattern === undefined || pattern.trim().length === 0)) {
    fail('bounds', 'rg command requires a nonempty pattern.')
  }

  return {
    op,
    path: pathResult?.output,
    pattern,
    start: parseOptionalInt(obj.start_line ?? obj.start, 1_000_000),
    end: parseOptionalInt(obj.end_line ?? obj.end, 1_000_000),
    levels: parseOptionalInt(obj.levels, 10),
    include: asStringArray(obj.include),
    exclude: asStringArray(obj.exclude),
  }
}

export function parseBatchCommands(toolArgs: Record<string, unknown>): {
  admitted: Array<{ key: string; cmd: NormalizedCommand }>
  truncatedBatch: boolean
} {
  const keys = Object.keys(toolArgs).filter(isCommandKey).sort()
  if (keys.length === 0 || !keys.includes('command1')) {
    fail('bounds', 'restricted_exec requires command1.')
  }
  const admitted = keys.slice(0, maxCommandsPerTurn).map(key => ({ key, cmd: normalizeCommand(toolArgs[key]) }))
  return { admitted, truncatedBatch: keys.length > admitted.length }
}
