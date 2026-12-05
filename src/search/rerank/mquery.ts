import type { GroupedFileResult } from './scoring.ts'
import { DevinError } from '../../errors.ts'
import { unaryProtoRequest } from '../../protocol/connect/client.ts'
import {
  decodeMQueryResponse,
  encodeMQueryRequest,
  modelQuery11791,
  modelQuery9905,
  mQueryPath,
} from '../../protocol/rpc/rerank.ts'
import { normalizeScores, rankByScores, toCandidateItem } from './scoring.ts'

export async function scoreWithMQuery(
  query: string,
  files: readonly GroupedFileResult[],
  apiKey: string,
  userJwt: string,
  apiBaseUrl: string,
  signal?: AbortSignal,
): Promise<GroupedFileResult[]> {
  const items = files.map(toCandidateItem)
  let rawScores: number[] | undefined
  for (const modelId of [modelQuery11791, modelQuery9905]) {
    try {
      const body = encodeMQueryRequest(apiKey, userJwt, query, items, modelId)
      const res = await unaryProtoRequest(mQueryPath, body, { baseUrl: apiBaseUrl, userJwt, signal, timeoutMs: 12_000 })
      const decoded = decodeMQueryResponse(res)
      if (decoded.length === items.length && decoded.some(item => item.status === 1)) {
        rawScores = decoded.map(item => (item.status === 1 ? item.score : 0))
        break
      }
    } catch (error) {
      if (error instanceof DevinError && error.code === 'cancelled') throw error
    }
  }
  if (rawScores === undefined) throw new DevinError('protocol', 'GetMQuery returned no valid scores.')
  return rankByScores(files, normalizeScores(rawScores), 0.8, query)
}
