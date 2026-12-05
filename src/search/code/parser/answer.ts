import * as valibot from 'valibot'
import { fail } from '../../../errors.ts'
import { isAsciiDigits } from '../../../shared/text.ts'

export interface AnswerReference {
  path: string
  start: number
  end: number
}

export const maxAnswerFiles = 24
const maxAnswerRangesTotal = 48

const positiveIntSchema = valibot.pipe(valibot.number(), valibot.safeInteger(), valibot.minValue(1))
const answerRangeSchema = valibot.looseObject({
  start: valibot.optional(positiveIntSchema),
  start_line: valibot.optional(positiveIntSchema),
  end: valibot.optional(positiveIntSchema),
  end_line: valibot.optional(positiveIntSchema),
})
const answerFileSchema = valibot.object({
  path: valibot.pipe(valibot.string(), valibot.minLength(1)),
  ranges: valibot.pipe(valibot.array(valibot.unknown()), valibot.minLength(1)),
})

function parseAnswerRanges(filePath: string, rawRanges: readonly unknown[], refs: AnswerReference[]): void {
  for (const rawRange of rawRanges.slice(0, 4)) {
    const parsed = valibot.safeParse(answerRangeSchema, rawRange)
    if (!parsed.success) fail('bounds', 'Invalid ANSWER range entry.')
    const start = parsed.output.start ?? parsed.output.start_line
    const end = parsed.output.end ?? parsed.output.end_line
    if (start === undefined || end === undefined || end < start) {
      fail('bounds', 'Invalid ANSWER line range bounds.')
    }
    if (refs.length < maxAnswerRangesTotal) refs.push({ path: filePath, start, end })
  }
}

export function parseStructuredAnswer(args: Record<string, unknown>, maxFiles = maxAnswerFiles): AnswerReference[] {
  if (typeof args.answer === 'string') {
    if (args.answer.length > 32_768) fail('bounds', 'Cloud answer exceeded its budget.')
    return parseXmlBlocks(extractXmlBody(args.answer, true), maxFiles)
  }
  if (!Array.isArray(args.files) || args.files.length > maxFiles) {
    fail('protocol', 'Invalid code search ANSWER files array.')
  }
  const refs: AnswerReference[] = []
  for (const item of args.files) {
    const parsed = valibot.safeParse(answerFileSchema, item)
    if (!parsed.success) fail('protocol', 'Invalid ANSWER file fields.')
    parseAnswerRanges(parsed.output.path, parsed.output.ranges, refs)
  }
  return refs
}

function extractXmlFilePath(header: string): string {
  if (!header.startsWith('<file')) fail('protocol', 'Invalid XML answer file block.')
  const afterTag = header.slice('<file'.length).trimStart()
  if (afterTag.length === header.length - '<file'.length || !afterTag.startsWith('path=')) {
    fail('protocol', 'Invalid XML answer file block.')
  }
  const quoted = afterTag.slice('path='.length)
  const quote = quoted[0]
  if (quote !== '"' && quote !== "'") fail('protocol', 'Invalid XML answer file block.')
  const endQuote = quoted.indexOf(quote, 1)
  if (endQuote <= 1 || quoted.slice(endQuote + 1).trim().length > 0) {
    fail('protocol', 'Invalid XML answer file block.')
  }
  const filePath = quoted.slice(1, endQuote)
  if (filePath.includes('<') || filePath.includes('>') || filePath.includes('&')) {
    fail('protocol', 'XML entities are not supported in answer paths.')
  }
  return filePath
}

function parsePositiveLineNumber(raw: string): number {
  if (raw.length === 0 || raw.length > 7 || !isAsciiDigits(raw)) {
    fail('bounds', 'Invalid XML answer range.')
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) fail('bounds', 'Invalid XML answer range.')
  return value
}

function parseXmlRangeBlock(remaining: string): { start: number; end: number; next: string } {
  if (!remaining.startsWith('<range>')) fail('bounds', 'Invalid XML answer range.')
  const closeIdx = remaining.indexOf('</range>', '<range>'.length)
  if (closeIdx < 0) fail('bounds', 'Invalid XML answer range.')
  const body = remaining.slice('<range>'.length, closeIdx).trim()
  const dashIdx = body.indexOf('-')
  let start: number
  let end: number
  if (dashIdx < 0) {
    start = parsePositiveLineNumber(body)
    end = start
  } else {
    start = parsePositiveLineNumber(body.slice(0, dashIdx).trim())
    end = parsePositiveLineNumber(body.slice(dashIdx + 1).trim())
    if (end < start) fail('bounds', 'Invalid XML answer range.')
  }
  return {
    start,
    end,
    next: remaining.slice(closeIdx + '</range>'.length).trim(),
  }
}

function parseXmlFileBlock(remaining: string): { refs: AnswerReference[]; nextRemaining: string } {
  const openEnd = remaining.indexOf('>')
  const closeIdx = openEnd < 0 ? -1 : remaining.indexOf('</file>', openEnd + 1)
  if (openEnd < 0 || closeIdx < 0) fail('protocol', 'Invalid XML answer file block.')

  const filePath = extractXmlFilePath(remaining.slice(0, openEnd))
  let ranges = remaining.slice(openEnd + 1, closeIdx).trim()
  const refs: AnswerReference[] = []
  while (ranges.length > 0) {
    const parsed = parseXmlRangeBlock(ranges)
    if (refs.length < 4) refs.push({ path: filePath, start: parsed.start, end: parsed.end })
    ranges = parsed.next
  }
  if (refs.length === 0) fail('protocol', 'Answer file block has no ranges.')
  return { refs, nextRemaining: remaining.slice(closeIdx + '</file>'.length).trim() }
}

function extractXmlBody(text: string, allowBareFiles: boolean): string {
  const trimmed = text.trim()
  if (trimmed === '<ANSWER/>' || (allowBareFiles && trimmed.length === 0)) return ''
  const openIdx = text.indexOf('<ANSWER>')
  const closeIdx = openIdx >= 0 ? text.lastIndexOf('</ANSWER>') : -1
  if (openIdx >= 0 && closeIdx > openIdx) {
    return text.slice(openIdx + '<ANSWER>'.length, closeIdx).trim()
  }
  if (allowBareFiles && trimmed.startsWith('<file')) return trimmed
  fail('protocol', 'Cloud returned no canonical code search answer.')
}

function parseXmlBlocks(xmlBody: string, maxFiles: number): AnswerReference[] {
  let remaining = xmlBody
  const refs: AnswerReference[] = []
  let fileCount = 0

  while (remaining.length > 0) {
    fileCount += 1
    if (fileCount > maxFiles) fail('bounds', 'Answer exceeded max file count.')
    const block = parseXmlFileBlock(remaining)
    for (const ref of block.refs) {
      if (refs.length < maxAnswerRangesTotal) refs.push(ref)
    }
    remaining = block.nextRemaining
  }
  return refs
}

export function parseXmlAnswer(text: string, maxFiles = maxAnswerFiles): AnswerReference[] {
  if (text.length > 32_768) fail('bounds', 'Cloud answer exceeded its budget.')
  return parseXmlBlocks(extractXmlBody(text, false), maxFiles)
}
