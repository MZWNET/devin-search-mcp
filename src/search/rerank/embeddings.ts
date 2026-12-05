import type { GroupedFileResult } from './scoring.ts'
import { DevinError } from '../../errors.ts'
import { unaryProtoRequest } from '../../protocol/connect/client.ts'
import {
  decodeEmbeddingsResponse,
  embeddingsPath,
  encodeEmbeddingsRequest,
  modelEmbed6591,
} from '../../protocol/rpc/rerank.ts'
import { cosineSimilarity, normalizeScores, rankByScores, toCandidateItem } from './scoring.ts'

export async function scoreWithEmbeddings(
  query: string,
  files: readonly GroupedFileResult[],
  userJwt: string,
  apiBaseUrl: string,
  signal?: AbortSignal,
): Promise<GroupedFileResult[]> {
  const documents = files.map(file => {
    const item = toCandidateItem(file)
    return `${item.relativePath}\n${item.snippet}`
  })
  const [queryResp, docResp] = await Promise.all([
    unaryProtoRequest(embeddingsPath, encodeEmbeddingsRequest([query], 2, modelEmbed6591), {
      baseUrl: apiBaseUrl,
      userJwt,
      signal,
      timeoutMs: 12_000,
    }),
    unaryProtoRequest(embeddingsPath, encodeEmbeddingsRequest(documents, 1, modelEmbed6591), {
      baseUrl: apiBaseUrl,
      userJwt,
      signal,
      timeoutMs: 12_000,
    }),
  ])
  const queryVec = decodeEmbeddingsResponse(queryResp)[0]
  const docVecs = decodeEmbeddingsResponse(docResp)
  if (queryVec === undefined || docVecs.length !== files.length) {
    throw new DevinError('protocol', 'GetEmbeddings returned incomplete vectors.')
  }
  const sims = docVecs.map(vec => cosineSimilarity(queryVec, vec))
  return rankByScores(files, normalizeScores(sims), 0.75, query)
}
