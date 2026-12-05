import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import process from 'node:process'
import * as valibot from 'valibot'
import { fail } from '../errors.ts'
import { hasControlOrWhitespace } from '../shared/text.ts'

const authBaseUrl = 'https://app.devin.ai/auth/cli/continue'
const tokenUrl = 'https://api.devin.ai/auth/cli/token'

const authorizationCodeSchema = valibot.pipe(
  valibot.string(),
  valibot.maxLength(8192),
  valibot.trim(),
  valibot.minLength(1),
  valibot.check(code => !hasControlOrWhitespace(code)),
)

const tokenExchangeSchema = valibot.object({
  token: valibot.pipe(valibot.string(), valibot.minLength(1), valibot.maxLength(16_384)),
})

export interface PkceAuthRequest {
  url: string
  verifier: string
}

export function buildPkceAuthUrl(): PkceAuthRequest {
  const verifier = crypto.randomBytes(64).toString('base64url')
  const state = crypto.randomBytes(32).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  const url = new URL(authBaseUrl)
  url.search = new URLSearchParams({
    state,
    prompt: 'select_account',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString()
  return { url: url.toString(), verifier }
}

function validateAuthorizationCode(raw: string): string {
  const parsed = valibot.safeParse(authorizationCodeSchema, raw)
  if (!parsed.success) fail('bounds', 'Invalid Devin authorization code.')
  return parsed.output
}

export async function exchangePkceCode(rawCode: string, verifier: string, timeoutMs = 20_000): Promise<string> {
  const code = validateAuthorizationCode(rawCode)
  let response: Response
  try {
    response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    })
  } catch (error) {
    fail('network', `Devin token exchange failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) {
    fail('auth', `Devin authorization code exchange failed (HTTP ${response.status}); please retry login.`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    fail('protocol', 'Devin token exchange returned invalid JSON.')
  }
  const parsed = valibot.safeParse(tokenExchangeSchema, payload)
  if (!parsed.success) fail('protocol', 'Devin token exchange did not return a valid session token.')
  return parsed.output.token
}

export function openBrowser(url: string): void {
  let command: string
  let args: string[]
  if (process.platform === 'darwin') {
    command = 'open'
    args = [url]
  } else if (process.platform === 'win32') {
    command = 'cmd'
    args = ['/c', 'start', '', url]
  } else {
    command = 'xdg-open'
    args = [url]
  }
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true })
    child.on('error', () => {})
    child.unref()
  } catch {}
}
