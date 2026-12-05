import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import * as valibot from 'valibot'
import { defaultApiBase, unaryProtoRequest } from '../protocol/connect/client.ts'
import { decodeJwtResponse, encodeJwtRequest, jwtPath } from '../protocol/rpc/auth.ts'
import { writePrivateFileAtomic } from '../shared/private-file.ts'
import { nonEmpty } from '../shared/text.ts'
import { encodeDevinCredential, parseJwtExpiry } from './token.ts'

export interface CachedUserJwt {
  userJwt: string
  apiBaseUrl: string
  expiresAt: number
}

const memoryCache = new Map<string, CachedUserJwt>()
const skewMs = 60_000
const fallbackTtlMs = 5 * 60_000

const cachedUserJwtSchema = valibot.object({
  userJwt: valibot.pipe(valibot.string(), valibot.minLength(1)),
  apiBaseUrl: valibot.pipe(valibot.string(), valibot.minLength(1)),
  expiresAt: valibot.pipe(valibot.number(), valibot.finite()),
})

function cacheDir(env: NodeJS.ProcessEnv): string {
  const xdgCache = nonEmpty(env.XDG_CACHE_HOME)
  const base = xdgCache === undefined ? path.join(os.homedir(), '.cache') : path.resolve(xdgCache)
  return path.join(base, 'devin-search-mcp')
}

function cacheKey(encodedToken: string, baseUrl: string): string {
  return crypto.createHash('sha256').update(`${encodedToken}\0${baseUrl}`).digest('hex').slice(0, 16)
}

function diskCachePath(key: string, env: NodeJS.ProcessEnv): string {
  return path.join(cacheDir(env), `jwt-${key}.json`)
}

function isCacheFresh(entry: CachedUserJwt, now = Date.now()): boolean {
  return entry.expiresAt - skewMs > now
}

function readDiskJwt(filePath: string): CachedUserJwt | undefined {
  try {
    const stat = fs.lstatSync(filePath)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 64 * 1024) return undefined
    const parsed = valibot.safeParse(cachedUserJwtSchema, JSON.parse(fs.readFileSync(filePath, 'utf8')))
    if (!parsed.success) return undefined
    return isCacheFresh(parsed.output) ? parsed.output : undefined
  } catch {
    return undefined
  }
}

function safeApiUrl(candidate: string | undefined, fallback: string): string {
  if (candidate === undefined || candidate.length === 0) return fallback
  try {
    const parsed = new URL(candidate)
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.username === '' &&
      parsed.password === ''
    ) {
      return parsed.origin
    }
  } catch {}
  return fallback
}

export interface UserJwtOptions {
  baseUrl?: string
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  timeoutMs?: number
}

export async function getUserJwt(rawToken: string, options: UserJwtOptions = {}): Promise<CachedUserJwt> {
  const env = options.env ?? process.env
  const encodedToken = encodeDevinCredential(rawToken)
  const envBase = nonEmpty(env.DEVIN_API_BASE)
  const authBaseUrl = nonEmpty(options.baseUrl) ?? envBase ?? defaultApiBase
  const key = cacheKey(encodedToken, authBaseUrl)
  const diskEnabled = env.DEVIN_JWT_CACHE !== '0'

  const inMem = memoryCache.get(key)
  if (inMem !== undefined && isCacheFresh(inMem)) return inMem

  if (diskEnabled) {
    const onDisk = readDiskJwt(diskCachePath(key, env))
    if (onDisk !== undefined) {
      memoryCache.set(key, onDisk)
      return onDisk
    }
  }

  const raw = await unaryProtoRequest(jwtPath, encodeJwtRequest(encodedToken), {
    baseUrl: authBaseUrl,
    compress: false,
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? 20_000,
  })
  const decoded = decodeJwtResponse(raw)
  const parsedExpiry = parseJwtExpiry(decoded.userJwt)
  const expiresAt = parsedExpiry.expirySource === 'jwt' ? parsedExpiry.expiresAt : Date.now() + fallbackTtlMs
  const apiBaseUrl = envBase ?? safeApiUrl(decoded.customApiServerUrl, authBaseUrl)

  const entry: CachedUserJwt = { userJwt: decoded.userJwt, apiBaseUrl, expiresAt }
  memoryCache.set(key, entry)

  if (diskEnabled) {
    try {
      const dir = cacheDir(env)
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      writePrivateFileAtomic(diskCachePath(key, env), JSON.stringify(entry))
    } catch {}
  }

  return entry
}

export function invalidateUserJwt(rawToken: string, options: Pick<UserJwtOptions, 'baseUrl' | 'env'> = {}): void {
  const env = options.env ?? process.env
  const encodedToken = encodeDevinCredential(rawToken)
  const authBaseUrl = nonEmpty(options.baseUrl) ?? nonEmpty(env.DEVIN_API_BASE) ?? defaultApiBase
  const key = cacheKey(encodedToken, authBaseUrl)
  memoryCache.delete(key)
  try {
    fs.rmSync(diskCachePath(key, env), { force: true })
  } catch {}
}
