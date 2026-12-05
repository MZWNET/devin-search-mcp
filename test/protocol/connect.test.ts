import { Buffer } from 'node:buffer'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { DevinError } from '../../src/errors.ts'
import { unaryProtoRequest } from '../../src/protocol/connect/client.ts'
import { frameConnectMessage } from '../../src/protocol/connect/framing.ts'
import { ProtobufWriter } from '../../src/protocol/protobuf/writer.ts'
import { decodeDevstralStream } from '../../src/protocol/rpc/devstral.ts'
import { connectTrailerFrame, useMockGateway } from '../helpers.ts'

const startMockGateway = useMockGateway()

describe('connect protocol transport & framing', () => {
  it('decodes Connect gzip stream frames, structured ChatToolCall, and trailer errors', () => {
    const textChunk = new ProtobufWriter().string(2, 'Hello world').build()
    const toolChunk = new ProtobufWriter()
      .message(3, new ProtobufWriter().string(1, 'c1').string(2, 'answer').string(3, '{"answer":"<ANSWER/>"}'))
      .build()

    const stream = Buffer.concat([
      frameConnectMessage(textChunk),
      frameConnectMessage(toolChunk),
      connectTrailerFrame(),
    ])
    const decoded = decodeDevstralStream(stream)
    expect(decoded.text).toBe('Hello world')
    expect(decoded.toolCalls).toEqual([{ id: 'c1', name: 'answer', argsJson: '{"answer":"<ANSWER/>"}' }])

    const errFrame = connectTrailerFrame({ error: { code: 'resource_exhausted', message: 'slow down' } })
    expect(() => decodeDevstralStream(errFrame)).toThrowError(DevinError)
  })

  it('handles gzipped unary responses without double-decompression and rejects corrupt gzip', async () => {
    const payload = new ProtobufWriter().string(1, 'jwt-from-gzip').build()
    const baseUrl = await startMockGateway((req, _body, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'content-type': 'application/proto', 'content-encoding': 'gzip' })
        res.end(gzipSync(payload))
        return
      }
      res.writeHead(200, { 'content-type': 'application/proto', 'content-encoding': 'gzip' })
      res.end(Buffer.from('not-valid-gzip'))
    })

    const received = await unaryProtoRequest('/ok', new ProtobufWriter().varint(1, 1).build(), {
      baseUrl,
      compress: false,
    })
    expect(received).toEqual(payload)

    await expect(
      unaryProtoRequest('/corrupt', new ProtobufWriter().varint(1, 1).build(), { baseUrl, compress: false }),
    ).rejects.toMatchObject({ code: 'protocol' })
  })
})
