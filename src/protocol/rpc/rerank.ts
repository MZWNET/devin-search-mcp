import { Buffer } from 'node:buffer'
import {
  decodeFields,
  floatField,
  floatListField,
  repeatedMessageFields,
  stringField,
  varintField,
} from '../protobuf/reader.ts'
import { ProtobufWriter } from '../protobuf/writer.ts'
import { encodeMetadata } from './metadata.ts'

export const mQueryPath = '/exa.api_server_pb.ApiServerService/GetMQuery'
export const embeddingsPath = '/exa.api_server_pb.ApiServerService/GetEmbeddings'
export const modelQuery11791 = 66
export const modelQuery9905 = 48
export const modelEmbed6591 = 20

export interface MQueryCandidateItem {
  relativePath: string
  nodeName: string
  startLine: number
  endLine: number
  snippet: string
}

export interface MQueryScore {
  status: number
  score: number
  error?: string
}

export function encodeMQueryRequest(
  apiKey: string,
  userJwt: string,
  query: string,
  items: readonly MQueryCandidateItem[],
  modelId = modelQuery11791,
): Buffer {
  const batch = new ProtobufWriter()
  for (const item of items) {
    const wp = new ProtobufWriter().string(2, item.relativePath).string(3, 'file:///codebase')
    const snippetValue = new ProtobufWriter().string(1, item.snippet)
    const snippetEntry = new ProtobufWriter().string(1, 'CONTEXT_SNIPPET_TYPE_RAW_SOURCE').message(2, snippetValue)

    const cci = new ProtobufWriter()
      .message(2, wp)
      .string(3, item.nodeName.length > 0 ? item.nodeName : item.relativePath)
      .varint(5, item.startLine)
      .varint(6, item.endLine)
      .varint(7, 4)
      .message(11, snippetEntry)
      .string(16, `file:///codebase/${item.relativePath}`)

    const subrange = new ProtobufWriter().varint(1, 1).varint(2, 0).varint(3, Buffer.byteLength(item.snippet, 'utf8'))
    const cciWithSubrange = new ProtobufWriter().message(1, cci).message(2, subrange)
    batch.message(1, cciWithSubrange)
  }

  return new ProtobufWriter()
    .message(1, encodeMetadata(apiKey, userJwt))
    .varint(2, modelId)
    .string(3, query)
    .message(4, batch)
    .build()
}

export function decodeMQueryResponse(payload: Uint8Array): MQueryScore[] {
  const root = decodeFields(payload)
  const out: MQueryScore[] = []
  for (const batchFields of repeatedMessageFields(root, 1)) {
    for (const scoreFields of repeatedMessageFields(batchFields, 1)) {
      const status = varintField(scoreFields, 1) ?? 0
      const score = floatField(scoreFields, 2) ?? 0
      const error = stringField(scoreFields, 3)
      out.push({ status, score, ...(error !== undefined && error.length > 0 ? { error } : {}) })
    }
  }
  return out
}

export function encodeEmbeddingsRequest(prompts: readonly string[], prefix: 1 | 2, modelId = modelEmbed6591): Buffer {
  const inner = new ProtobufWriter()
  for (const prompt of prompts) inner.string(1, prompt)
  inner.varint(2, 1).varint(3, prefix).varint(4, modelId)
  return new ProtobufWriter().message(1, inner).varint(3, 1).varint(4, modelId).build()
}

export function decodeEmbeddingsResponse(payload: Uint8Array): number[][] {
  const root = decodeFields(payload)
  const responseFields = repeatedMessageFields(root, 1)[0]
  if (responseFields === undefined) return []
  return repeatedMessageFields(responseFields, 1).map(embeddingFields => floatListField(embeddingFields, 1))
}
