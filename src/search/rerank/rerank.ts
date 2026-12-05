import type { GroupedFileResult, RerankMode, RerankResult } from './scoring.ts'
import { DevinError } from '../../errors.ts'
import { scoreWithEmbeddings } from './embeddings.ts'
import { scoreWithMQuery } from './mquery.ts'
import { rankByScores } from './scoring.ts'

export interface RerankOptions {
  query: string
  files: readonly GroupedFileResult[]
  apiKey: string
  userJwt: string
  apiBaseUrl: string
  mode: RerankMode
  signal?: AbortSignal
}

async function tryEngine(
  engine: 'mquery' | 'embeddings',
  options: RerankOptions,
  errors: string[],
): Promise<RerankResult | undefined> {
  const { query, files, apiKey, userJwt, apiBaseUrl, signal } = options
  try {
    const scored =
      engine === 'mquery'
        ? await scoreWithMQuery(query, files, apiKey, userJwt, apiBaseUrl, signal)
        : await scoreWithEmbeddings(query, files, userJwt, apiBaseUrl, signal)
    return { files: scored, engine }
  } catch (error) {
    if (error instanceof DevinError && error.code === 'cancelled') throw error
    errors.push(`${engine}: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

export async function rerankFiles(options: RerankOptions): Promise<RerankResult> {
  const { query, files, mode } = options
  if (mode === 'off') return { files: [...files], engine: 'off' }
  if (files.length <= 1) return { files: [...files], engine: 'local' }

  const errors: string[] = []
  if (mode === 'auto' || mode === 'mquery') {
    const result = await tryEngine('mquery', options, errors)
    if (result !== undefined) return result
  }

  if (mode === 'auto' || mode === 'embeddings') {
    const result = await tryEngine('embeddings', options, errors)
    if (result !== undefined) return result
  }

  const fallbackFiles = rankByScores(
    files,
    files.map((_, idx) => (files.length > 1 ? 1 - idx / (files.length - 1) : 1)),
    0.75,
    query,
  )
  return {
    files: fallbackFiles,
    engine: 'local',
    ...(errors.length > 0 ? { note: `Cloud reranker unavailable (${errors.join('; ')}); used local ranking.` } : {}),
  }
}
