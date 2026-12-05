import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { DevinError } from '../../src/errors.ts'
import { frameConnectMessage } from '../../src/protocol/connect/framing.ts'
import { ProtobufWriter } from '../../src/protocol/protobuf/writer.ts'
import { decodeDevstralStream } from '../../src/protocol/rpc/devstral.ts'
import { connectTrailerFrame } from '../helpers.ts'

describe('connect stream framing', () => {
  it('decodes Connect gzip stream frames, structured ChatToolCall, and trailer errors', () => {
    const textChunk = new ProtobufWriter().string(2, 'Hello world').build()
    const toolChunk = new ProtobufWriter()
      .message(3, new ProtobufWriter().string(1, 'c1').string(2, 'ANSWER').string(3, '{"files":[]}'))
      .build()

    const stream = Buffer.concat([
      frameConnectMessage(textChunk),
      frameConnectMessage(toolChunk),
      connectTrailerFrame(),
    ])
    const decoded = decodeDevstralStream(stream)
    expect(decoded.text).toBe('Hello world')
    expect(decoded.toolCalls).toEqual([{ id: 'c1', name: 'ANSWER', argsJson: '{"files":[]}' }])

    const errFrame = connectTrailerFrame({ error: { code: 'resource_exhausted', message: 'slow down' } })
    expect(() => decodeDevstralStream(errFrame)).toThrowError(DevinError)
  })
})
