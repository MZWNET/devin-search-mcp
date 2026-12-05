import { Buffer } from 'node:buffer'
import { gzipSync } from 'node:zlib'
import { DevinError, fail, isRateLimitStatus, rateLimitMessage } from '../../errors.ts'
import { checkAborted, sleepWithSignal, withDeadline } from '../../shared/abort.ts'
import { trimTrailingSlashes } from '../../shared/text.ts'
import { frameConnectMessage } from './framing.ts'

export const defaultApiBase = 'https://server.self-serve.windsurf.com'

export interface ConnectCallOptions {
  baseUrl?: string
  timeoutMs?: number
  maxRetries?: number
  signal?: AbortSignal
  compress?: boolean
  userJwt?: string
}

function classifyHttpStatus(status: number, context: string): never {
  if (status === 401 || status === 403) fail('auth', `Devin authentication rejected (${status}) during ${context}.`)
  if (status === 413) fail('payloadTooLarge', `Devin request payload exceeded limit (413) during ${context}.`)
  if (isRateLimitStatus(status)) fail('rateLimit', rateLimitMessage)
  fail('network', `Devin ${context} failed with HTTP ${status}.`)
}

export async function unaryProtoRequest(
  pathName: string,
  protoBytes: Uint8Array,
  options: ConnectCallOptions = {},
): Promise<Buffer> {
  const baseUrl = trimTrailingSlashes(options.baseUrl ?? defaultApiBase)
  const timeoutMs = options.timeoutMs ?? 25_000
  const compress = options.compress ?? true
  const signal = withDeadline(options.signal, timeoutMs)

  const headers: Record<string, string> = {
    'content-type': 'application/proto',
    'connect-protocol-version': '1',
    'accept-encoding': 'gzip',
    'user-agent': 'connect-go/1.18.1 (go1.25.5)',
  }
  if (options.userJwt !== undefined && options.userJwt.length > 0) {
    headers.authorization = `Bearer ${options.userJwt}`
  }

  let body: Buffer
  if (compress) {
    body = gzipSync(protoBytes)
    headers['content-encoding'] = 'gzip'
  } else {
    body = Buffer.from(protoBytes)
  }

  let response: Response
  try {
    response = await fetch(`${baseUrl}${pathName}`, {
      method: 'POST',
      headers,
      body: new Uint8Array(body),
      signal,
    })
  } catch (error) {
    checkAborted(options.signal)
    if (error instanceof DevinError) throw error
    fail('network', `Devin ${pathName} request failed.`)
  }

  if (!response.ok) classifyHttpStatus(response.status, pathName)

  let raw: Buffer
  try {
    raw = Buffer.from(await response.arrayBuffer())
  } catch (error) {
    checkAborted(options.signal)
    if (error instanceof DevinError) throw error
    fail('protocol', `Devin ${pathName} returned unreadable response body.`)
  }
  if (raw.length > 4 * 1024 * 1024) fail('bounds', `Devin ${pathName} response exceeded 4 MiB limit.`)
  return raw
}

async function sendStreamAttempt(
  url: string,
  headers: Record<string, string>,
  framed: Buffer,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  pathName: string,
): Promise<Buffer | undefined> {
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: new Uint8Array(framed),
    signal: withDeadline(signal, timeoutMs + 5000),
  })

  if (!response.ok) {
    if (response.status === 401 || response.status === 403 || response.status === 413) {
      classifyHttpStatus(response.status, pathName)
    }
    if (isRateLimitStatus(response.status) || response.status >= 500) return undefined
    classifyHttpStatus(response.status, pathName)
  }

  return Buffer.from(await response.arrayBuffer())
}

async function tryStreamAttempt(
  url: string,
  headers: Record<string, string>,
  framed: Buffer,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  pathName: string,
  isLast: boolean,
): Promise<Buffer | undefined> {
  checkAborted(signal)
  try {
    const body = await sendStreamAttempt(url, headers, framed, timeoutMs, signal, pathName)
    if (body !== undefined) return body
    if (isLast) fail('rateLimit', rateLimitMessage)
    return undefined
  } catch (error) {
    checkAborted(signal)
    if (error instanceof DevinError && (error.code === 'auth' || error.code === 'payloadTooLarge')) throw error
    if (isLast) {
      if (error instanceof DevinError) throw error
      fail('network', `Devin streaming request ${pathName} failed.`)
    }
    return undefined
  }
}

export async function streamConnectRequest(
  pathName: string,
  protoBytes: Uint8Array,
  options: ConnectCallOptions = {},
): Promise<Buffer> {
  const baseUrl = trimTrailingSlashes(options.baseUrl ?? defaultApiBase)
  const timeoutMs = options.timeoutMs ?? 30_000
  const maxRetries = options.maxRetries ?? 2
  const framed = frameConnectMessage(protoBytes, true)

  const headers: Record<string, string> = {
    'content-type': 'application/connect+proto',
    'connect-protocol-version': '1',
    'connect-accept-encoding': 'gzip',
    'connect-content-encoding': 'gzip',
    'connect-timeout-ms': String(timeoutMs),
    'accept-encoding': 'identity',
    'user-agent': 'connect-go/1.18.1 (go1.25.5)',
  }
  if (options.userJwt !== undefined && options.userJwt.length > 0) {
    headers.authorization = `Bearer ${options.userJwt}`
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const body = await tryStreamAttempt(
      `${baseUrl}${pathName}`,
      headers,
      framed,
      timeoutMs,
      options.signal,
      pathName,
      attempt === maxRetries,
    )
    if (body !== undefined) return body
    await sleepWithSignal(1000 * (attempt + 1), options.signal)
  }

  fail('network', `Devin streaming request ${pathName} failed.`)
}
