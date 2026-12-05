import type { CredentialOptions } from '../../auth/credentials.ts'
import type { GroupedFileResult, RerankMode } from '../rerank/scoring.ts'
import process from 'node:process'
import { resolveCredential } from '../../auth/credentials.ts'
import { getUserJwt } from '../../auth/jwt-cache.ts'
import { redactSecrets } from '../../auth/token.ts'
import { fail } from '../../errors.ts'
import { SandboxExecutor } from '../../sandbox/commands/executor.ts'
import { buildRepoMap } from '../../sandbox/repo-map/repo-map.ts'
import { resolveRipgrepBinary } from '../../sandbox/ripgrep.ts'
import { WorkspaceSandbox } from '../../sandbox/workspace.ts'
import { withDeadline } from '../../shared/abort.ts'
import { withRemoteSearchLock } from '../../shared/process-lock.ts'
import { nonEmpty } from '../../shared/text.ts'
import { rerankFiles } from '../rerank/rerank.ts'
import { groupVerifiedSnippets } from '../rerank/scoring.ts'
import { formatSearchOutput, verifyReferences } from './format.ts'
import { precheckRateLimit } from './gateway.ts'
import { maxAnswerFiles } from './parser/answer.ts'
import { runPlanningLoop } from './planner.ts'
import { buildInitialUserMessage } from './prompt.ts'

export interface CodeSearchOptions {
  query: string
  projectPath?: string
  subPath?: string
  treeDepth?: number
  maxTurns?: number
  maxResults?: number
  excludePaths?: readonly string[]
  rerank?: RerankMode
  signal?: AbortSignal
  credentialOptions?: CredentialOptions
}

export interface CodeSearchResult {
  content: string
  files: GroupedFileResult[]
  rgPatterns: string[]
  rerankEngine: string
  turnsUsed: number
}

const searchDeadlineMs = 90_000

export async function codeSearch(options: CodeSearchOptions): Promise<CodeSearchResult> {
  const startedAt = Date.now()
  const env = options.credentialOptions?.env ?? process.env
  const deadlineSignal = withDeadline(options.signal, searchDeadlineMs)
  const query = options.query.trim()
  if (query.length === 0 || query.length > 8192) fail('bounds', 'Code search query is empty or too long.')

  const maxTurns = Math.max(1, Math.min(6, options.maxTurns ?? 4))
  const maxResults = Math.max(1, Math.min(20, options.maxResults ?? 8))
  const treeDepth = Math.max(1, Math.min(6, options.treeDepth ?? 3))
  const rerankMode: RerankMode = options.rerank ?? 'auto'
  const candidateLimit = rerankMode === 'off' ? maxResults : Math.min(maxAnswerFiles, maxResults * 2)

  const rootDir = options.projectPath ?? nonEmpty(env.DEVIN_SEARCH_WORKSPACE) ?? process.cwd()
  const sandbox = new WorkspaceSandbox(rootDir, options.subPath ?? '', options.excludePaths ?? [])
  const rgBinary = resolveRipgrepBinary(env)
  const executor = new SandboxExecutor(sandbox, rgBinary)
  const repoMap = buildRepoMap(sandbox, query, treeDepth, rgBinary)
  const cred = resolveCredential(options.credentialOptions)

  return withRemoteSearchLock(env, deadlineSignal, async () => {
    const jwtState = await getUserJwt(cred.rawToken, { env, signal: deadlineSignal })
    await precheckRateLimit(cred.token, jwtState.userJwt, jwtState.apiBaseUrl, deadlineSignal)

    const messages = [buildInitialUserMessage(query, repoMap, sandbox.root)]
    const turnState = await runPlanningLoop(
      cred,
      jwtState,
      executor,
      messages,
      maxTurns,
      candidateLimit,
      env,
      deadlineSignal,
    )
    if (turnState.references === undefined) fail('protocol', 'Devin search returned no final answer.')

    const verified = verifyReferences(sandbox, turnState.references, deadlineSignal)
    const grouped = groupVerifiedSnippets(verified)
    const reranked = await rerankFiles({
      query,
      files: grouped,
      apiKey: cred.token,
      userJwt: jwtState.userJwt,
      apiBaseUrl: jwtState.apiBaseUrl,
      mode: rerankMode,
      signal: deadlineSignal,
    })

    const finalFiles = reranked.files.slice(0, maxResults)
    const secrets = [cred.rawToken, cred.token, jwtState.userJwt, sandbox.root]
    const rawText = formatSearchOutput({
      files: finalFiles,
      partial: executor.partial || sandbox.truncatedListing,
      rgPatterns: executor.collectedRgPatterns,
      rerankEngine: reranked.engine,
      turnsUsed: turnState.turnsUsed,
      totalVerifiedFiles: grouped.length,
      elapsedMs: Date.now() - startedAt,
      treeDepth: repoMap.depth,
      fellBack: repoMap.fellBack,
      rerankNote: reranked.note,
    })

    return {
      content: redactSecrets(rawText, secrets),
      files: finalFiles,
      rgPatterns: executor.collectedRgPatterns,
      rerankEngine: reranked.engine,
      turnsUsed: turnState.turnsUsed,
    }
  })
}
