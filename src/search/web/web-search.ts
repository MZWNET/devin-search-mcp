import type { CredentialOptions, ResolvedCredential } from '../../auth/credentials.ts'
import type { WebSearchResult } from './parse.ts'
import process from 'node:process'
import { resolveCredential, revokePkceCredential } from '../../auth/credentials.ts'
import { DevinError, fail, isRateLimitStatus, rateLimitMessage } from '../../errors.ts'
import { webSearchPath } from '../../protocol/rpc/metadata.ts'
import { checkAborted, withDeadline } from '../../shared/abort.ts'
import { nonEmpty, trimTrailingSlashes } from '../../shared/text.ts'
import { parseWebSearchPayload } from './parse.ts'

export interface WebSearchOptions {
  query: string
  maxResults?: number
  signal?: AbortSignal
  credentialOptions?: CredentialOptions
}

const defaultWebHosts = ['https://server.codeium.com', 'https://server.self-serve.windsurf.com'] as const
const webTimeoutMs = 20_000

async function queryWebHost(
  host: string,
  token: string,
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<{ status: number; text: string }> {
  const response = await fetch(`${trimTrailingSlashes(host)}${webSearchPath}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'connect-protocol-version': '1',
      accept: 'application/json',
      'user-agent': 'windsurf/1.9600.41',
    },
    body: JSON.stringify({
      metadata: {
        apiKey: token,
        ideName: 'windsurf',
        ideVersion: '1.9600.41',
        extensionName: 'windsurf',
        extensionVersion: '1.9600.41',
        locale: 'en',
      },
      query,
      limit,
    }),
    signal,
    redirect: 'manual',
  })
  return { status: response.status, text: await response.text() }
}

async function tryQueryHost(
  host: string,
  token: string,
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<{ status: number; text: string } | undefined> {
  try {
    return await queryWebHost(host, token, query, limit, signal)
  } catch (error) {
    checkAborted(signal)
    if (error instanceof DevinError) throw error
    return undefined
  }
}

async function searchAcrossHosts(
  hosts: readonly string[],
  cred: ResolvedCredential,
  query: string,
  limit: number,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<WebSearchResult> {
  let authRejected = 0
  let rateLimited = false

  for (const host of hosts) {
    checkAborted(signal)
    const response = await tryQueryHost(host, cred.token, query, limit, signal)
    if (response === undefined) continue
    if (response.status === 401 || response.status === 403) {
      authRejected += 1
      continue
    }
    if (isRateLimitStatus(response.status)) {
      rateLimited = true
      continue
    }
    if (response.status >= 200 && response.status < 300) {
      return parseWebSearchPayload(response.text, limit, cred.token)
    }
  }

  if (hosts.length > 0 && authRejected === hosts.length) {
    revokePkceCredential(cred, env)
    fail('auth', 'Devin session rejected; please log in again.')
  }
  if (rateLimited) fail('rateLimit', rateLimitMessage)
  fail('network', 'Devin web search failed on all hosts.')
}

export async function webSearch(options: WebSearchOptions): Promise<WebSearchResult> {
  const env = options.credentialOptions?.env ?? process.env
  const deadlineSignal = withDeadline(options.signal, webTimeoutMs)
  const query = options.query.trim()
  if (query.length === 0 || query.length > 8192) fail('bounds', 'Devin web query is empty or too long.')

  const rawLimit = options.maxResults ?? 5
  if (!Number.isFinite(rawLimit)) fail('bounds', 'Invalid Devin result count.')
  const limit = Math.min(10, Math.max(1, Math.trunc(rawLimit)))

  const cred = resolveCredential(options.credentialOptions)
  const explicitBase = nonEmpty(env.DEVIN_API_BASE)
  const hosts = explicitBase === undefined ? [...defaultWebHosts] : [explicitBase]
  return searchAcrossHosts(hosts, cred, query, limit, env, deadlineSignal)
}
