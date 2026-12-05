import { Buffer } from 'node:buffer'
import { gunzipSync, gzipSync } from 'node:zlib'
import * as valibot from 'valibot'
import { fail } from '../../errors.ts'

const streamTrailerSchema = valibot.object({
  error: valibot.optional(
    valibot.object({
      code: valibot.optional(valibot.string()),
      message: valibot.optional(valibot.string()),
    }),
  ),
})

export function frameConnectMessage(payload: Uint8Array, compress = true): Buffer {
  const body = compress ? gzipSync(payload) : Buffer.from(payload)
  const header = Buffer.alloc(5)
  header[0] = compress ? 1 : 0
  header.writeUInt32BE(body.length, 1)
  return Buffer.concat([header, body])
}

export function readConnectFrame(
  view: Buffer,
  offset: number,
  maxBytes: number,
): { flags: number; payload: Buffer; nextOffset: number } {
  if (offset + 5 > view.length) fail('protocol', 'Partial or trailing Devin stream frame.')
  const flags = view[offset]
  const length = view.readUInt32BE(offset + 1)
  const end = offset + 5 + length
  if ((flags & ~3) !== 0 || length > maxBytes || end > view.length) {
    fail('protocol', 'Invalid or partial Devin stream frame.')
  }
  let payload: Buffer = view.subarray(offset + 5, end)
  if ((flags & 1) !== 0) {
    try {
      payload = gunzipSync(payload, { maxOutputLength: maxBytes })
    } catch {
      fail('protocol', 'Invalid or oversized Devin gzip frame.')
    }
  }
  return { flags, payload, nextOffset: end }
}

export function handleStreamTrailer(payload: Buffer): void {
  let trailerObj: unknown
  try {
    trailerObj = JSON.parse(payload.toString('utf8'))
  } catch {
    fail('protocol', 'Malformed Devin stream trailer.')
  }
  const parsed = valibot.safeParse(streamTrailerSchema, trailerObj)
  if (!parsed.success) fail('protocol', 'Malformed Devin stream trailer.')
  const err = parsed.output.error
  if (err === undefined) return
  const code = err.code?.toLowerCase() ?? 'unknown'
  const message = err.message ?? 'Devin stream reported an error.'
  if (code === 'resource_exhausted' || code === 'unavailable') fail('rateLimit', message)
  if (code === 'unauthenticated' || code === 'permission_denied') fail('auth', message)
  fail('protocol', `${code}: ${message}`)
}
