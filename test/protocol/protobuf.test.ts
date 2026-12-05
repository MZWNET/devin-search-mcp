import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { decodeFields, stringField } from '../../src/protocol/protobuf/reader.ts'
import { ProtobufWriter } from '../../src/protocol/protobuf/writer.ts'

describe('protobuf codec', () => {
  it('encodes and decodes varint, strings, bytes, messages, and skips fixed fields', () => {
    const nested = new ProtobufWriter().string(1, 'inner')
    const base = new ProtobufWriter()
      .varint(1, 42)
      .string(2, 'hello')
      .bytes(3, Buffer.from([1, 2]))
      .message(4, nested)
      .build()

    const fixedFields = Buffer.concat([
      Buffer.from([(5 << 3) | 5, 0, 0, 0, 0]),
      Buffer.from([(6 << 3) | 1, 0, 0, 0, 0, 0, 0, 0, 0]),
    ])
    const fields = decodeFields(Buffer.concat([base, fixedFields]))

    expect(fields.map(field => [field.field, field.wire])).toEqual([
      [1, 0],
      [2, 2],
      [3, 2],
      [4, 2],
      [5, 5],
      [6, 1],
    ])
    expect(fields[0]?.varint).toBe(42)
    expect(stringField(fields, 2)).toBe('hello')
    expect(Buffer.from(fields[2]?.bytes ?? [])).toEqual(Buffer.from([1, 2]))
    expect(stringField(decodeFields(fields[3].bytes ?? new Uint8Array()), 1)).toBe('inner')
  })
})
