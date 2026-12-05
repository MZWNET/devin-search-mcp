import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { decodeFields, floatField, floatListField, stringField } from '../../src/protocol/protobuf/reader.ts'
import { ProtobufWriter } from '../../src/protocol/protobuf/writer.ts'

describe('protobuf codec', () => {
  it('encodes and decodes varint, strings, float32, and packed float lists', () => {
    const packed = Buffer.allocUnsafe(8)
    packed.writeFloatLE(0.25, 0)
    packed.writeFloatLE(0.75, 4)

    const bytes = new ProtobufWriter().varint(1, 42).string(2, 'hello').float32(3, 1.5).bytes(4, packed).build()

    const fields = decodeFields(bytes)
    expect(stringField(fields, 2)).toBe('hello')
    expect(floatField(fields, 3)).toBeCloseTo(1.5, 5)
    expect(floatListField(fields, 4).map(n => Number(n.toFixed(2)))).toEqual([0.25, 0.75])
  })
})
