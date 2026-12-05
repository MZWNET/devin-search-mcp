import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { decodeFields, stringField } from '../../src/protocol/protobuf/reader.ts'
import { ProtobufWriter } from '../../src/protocol/protobuf/writer.ts'
import { encodeDevstralRequest } from '../../src/protocol/rpc/devstral.ts'
import {
  decodeEmbeddingsResponse,
  decodeMQueryResponse,
  encodeEmbeddingsRequest,
  encodeMQueryRequest,
} from '../../src/protocol/rpc/rerank.ts'

describe('devin protocol messages', () => {
  it('encodes toolsJson on field 3 of GetDevstralStreamRequest', () => {
    const req = encodeDevstralRequest(
      'devin-session-token$abc',
      'jwt-1',
      'sys',
      [{ role: 'user', content: 'hi' }],
      '[{"type":"function"}]',
    )
    const fields = decodeFields(req)
    expect(stringField(fields, 3)).toBe('[{"type":"function"}]')
  })

  it('encodes MQuery & Embeddings requests and decodes response scores/vectors', () => {
    const mQueryReq = encodeMQueryRequest('tok', 'jwt', 'auth flow', [
      {
        relativePath: 'src/auth.ts',
        nodeName: 'resolveCredential',
        startLine: 10,
        endLine: 30,
        snippet: 'export function resolveCredential() {}',
      },
    ])
    const mQueryFields = decodeFields(mQueryReq)
    expect(stringField(mQueryFields, 3)).toBe('auth flow')

    const scoreMsg = new ProtobufWriter().varint(1, 1).float32(2, 0.875)
    const batchMsg = new ProtobufWriter().message(1, scoreMsg)
    const mQueryResp = new ProtobufWriter().message(1, batchMsg).build()
    const scores = decodeMQueryResponse(mQueryResp)
    expect(scores[0]?.status).toBe(1)
    expect(scores[0]?.score).toBeCloseTo(0.875, 5)

    const embReq = encodeEmbeddingsRequest(['query'], 2)
    expect(decodeFields(embReq).length).toBeGreaterThan(0)

    const vecBuf = Buffer.allocUnsafe(12)
    vecBuf.writeFloatLE(1, 0)
    vecBuf.writeFloatLE(0, 4)
    vecBuf.writeFloatLE(0.5, 8)
    const embResp = new ProtobufWriter()
      .message(1, new ProtobufWriter().message(1, new ProtobufWriter().bytes(1, vecBuf)))
      .build()
    expect(decodeEmbeddingsResponse(embResp)).toEqual([[1, 0, 0.5]])
  })
})
