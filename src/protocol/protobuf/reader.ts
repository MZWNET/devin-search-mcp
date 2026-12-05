import { Buffer } from 'node:buffer'
import { fail } from '../../errors.ts'

export interface DecodedField {
  field: number
  wire: 0 | 1 | 2 | 5
  varint?: number
  bytes?: Uint8Array
  fixed32?: Uint8Array
}

const maxDecodedFields = 16_384

function readVarintAt(buffer: Uint8Array, startOffset: number): { value: number; nextOffset: number } {
  let offset = startOffset
  let result = 0
  let shift = 0
  while (offset < buffer.length) {
    const byte = buffer[offset++]
    result |= (byte & 127) << shift
    if ((byte & 0x80) === 0) return { value: result >>> 0, nextOffset: offset }
    shift += 7
    if (shift > 35) fail('protocol', 'Oversized protobuf varint.')
  }
  fail('protocol', 'Truncated protobuf varint.')
}

function decodeSingleField(buffer: Uint8Array, startOffset: number): { decoded: DecodedField; nextOffset: number } {
  const { value: tag, nextOffset: afterTag } = readVarintAt(buffer, startOffset)
  const field = tag >>> 3
  const wire = tag & 7
  if (field === 0) fail('protocol', 'Invalid zero protobuf field.')

  if (wire === 0) {
    const { value, nextOffset } = readVarintAt(buffer, afterTag)
    return { decoded: { field, wire: 0, varint: value }, nextOffset }
  }
  if (wire === 2) {
    const { value: length, nextOffset: dataStart } = readVarintAt(buffer, afterTag)
    const end = dataStart + length
    if (end > buffer.length) fail('protocol', 'Truncated protobuf length-delimited field.')
    return { decoded: { field, wire: 2, bytes: buffer.subarray(dataStart, end) }, nextOffset: end }
  }
  if (wire === 5) {
    if (afterTag + 4 > buffer.length) fail('protocol', 'Truncated protobuf fixed32 field.')
    return { decoded: { field, wire: 5, fixed32: buffer.subarray(afterTag, afterTag + 4) }, nextOffset: afterTag + 4 }
  }
  if (wire === 1) {
    if (afterTag + 8 > buffer.length) fail('protocol', 'Truncated protobuf fixed64 field.')
    return { decoded: { field, wire: 1 }, nextOffset: afterTag + 8 }
  }
  fail('protocol', `Unsupported protobuf wire type: ${wire}.`)
}

export function decodeFields(buffer: Uint8Array): DecodedField[] {
  const fields: DecodedField[] = []
  let offset = 0
  while (offset < buffer.length) {
    const { decoded, nextOffset } = decodeSingleField(buffer, offset)
    fields.push(decoded)
    offset = nextOffset
    if (fields.length > maxDecodedFields) fail('bounds', 'Too many protobuf fields.')
  }
  return fields
}

export function stringField(fields: readonly DecodedField[], fieldNumber: number): string | undefined {
  const bytes = fields.find(field => field.field === fieldNumber && field.wire === 2)?.bytes
  return bytes === undefined ? undefined : Buffer.from(bytes).toString('utf8')
}

export function varintField(fields: readonly DecodedField[], fieldNumber: number): number | undefined {
  return fields.find(field => field.field === fieldNumber && field.wire === 0)?.varint
}

export function floatField(fields: readonly DecodedField[], fieldNumber: number): number | undefined {
  const bytes = fields.find(field => field.field === fieldNumber && field.wire === 5)?.fixed32
  return bytes === undefined ? undefined : Buffer.from(bytes).readFloatLE(0)
}

export function repeatedMessageFields(fields: readonly DecodedField[], fieldNumber: number): DecodedField[][] {
  return fields
    .filter(field => field.field === fieldNumber && field.wire === 2 && field.bytes !== undefined)
    .map(field => decodeFields(field.bytes!))
}

export function floatListField(fields: readonly DecodedField[], fieldNumber: number): number[] {
  const out: number[] = []
  for (const field of fields) {
    if (field.field !== fieldNumber) continue
    if (field.wire === 5 && field.fixed32 !== undefined) {
      out.push(Buffer.from(field.fixed32).readFloatLE(0))
    } else if (field.wire === 2 && field.bytes !== undefined) {
      if (field.bytes.length % 4 !== 0) fail('protocol', 'Invalid packed float list length.')
      const buf = Buffer.from(field.bytes)
      for (let offset = 0; offset < buf.length; offset += 4) {
        out.push(buf.readFloatLE(offset))
      }
    }
  }
  return out
}
