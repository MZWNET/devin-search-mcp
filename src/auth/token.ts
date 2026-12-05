import { Buffer } from 'node:buffer'
import * as valibot from 'valibot'
import { fail } from '../errors.ts'
import { hasControlOrWhitespace } from '../shared/text.ts'

const devinSessionTokenPrefix = 'devin-session-token$'
const fallbackExpiresMs = 365 * 24 * 60 * 60 * 1000
const maxTokenLength = 16_384

const jwtExpSchema = valibot.looseObject({
  exp: valibot.pipe(valibot.number(), valibot.finite(), valibot.gtValue(0)),
})

const validatedTokenSchema = valibot.pipe(
  valibot.string(),
  valibot.trim(),
  valibot.minLength(1),
  valibot.maxLength(maxTokenLength),
  valibot.check(token => !hasControlOrWhitespace(token)),
)

export function encodeDevinCredential(raw: string): string {
  const token = raw.trim()
  if (!token) return ''
  if (token.startsWith(devinSessionTokenPrefix)) return token
  // Bare three-segment JWTs must be prefixed so Cascade accepts them as Devin session tokens
  return token.split('.').length === 3 ? `${devinSessionTokenPrefix}${token}` : token
}

function stripSessionPrefix(token: string): string {
  const trimmed = token.trim()
  return trimmed.startsWith(devinSessionTokenPrefix) ? trimmed.slice(devinSessionTokenPrefix.length) : trimmed
}

function secretVariants(secret: string): string[] {
  const trimmed = secret.trim()
  if (!trimmed) return []
  return [...new Set([trimmed, encodeDevinCredential(trimmed), stripSessionPrefix(trimmed)])].filter(Boolean)
}

export function redactSecrets(text: string, secrets: readonly string[]): string {
  const all = new Set<string>()
  for (const secret of secrets) {
    for (const variant of secretVariants(secret)) all.add(variant)
  }
  let output = text
  for (const variant of [...all].sort((a, b) => b.length - a.length)) {
    output = output.split(variant).join('[redacted]')
  }
  return output
}

export function validateExtractedToken(raw: string, origin: string): string {
  const parsed = valibot.safeParse(validatedTokenSchema, raw)
  if (!parsed.success) fail('auth', `Invalid Devin credential in ${origin}.`)
  return parsed.output
}

export function parseJwtExpiry(
  token: string,
  now = Date.now(),
): { expiresAt: number; expirySource: 'jwt' | 'fallback' } {
  try {
    const segment = stripSessionPrefix(token).split('.')[1]
    if (segment !== undefined && segment.length > 0) {
      const decoded = valibot.safeParse(jwtExpSchema, JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')))
      if (decoded.success) {
        return { expiresAt: decoded.output.exp * 1000 - 60_000, expirySource: 'jwt' }
      }
    }
  } catch {
    // Opaque tokens use fallback expiry
  }
  return { expiresAt: now + fallbackExpiresMs, expirySource: 'fallback' }
}
