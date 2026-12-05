import type { ResolvedCredential } from '../../auth/credentials.ts'
import type { ChatMessageWire, DecodedDevstralStream } from '../../protocol/rpc/devstral.ts'
import type { Buffer } from 'node:buffer'
import { revokePkceCredential } from '../../auth/credentials.ts'
import { getUserJwt, invalidateUserJwt } from '../../auth/jwt-cache.ts'
import { DevinError } from '../../errors.ts'
import { streamConnectRequest, unaryProtoRequest } from '../../protocol/connect/client.ts'
import {
  decodeDevstralStream,
  defaultSearchModel,
  encodeDevstralRequest,
  encodeRateLimitRequest,
  rateLimitPath,
  streamPath,
} from '../../protocol/rpc/devstral.ts'

export interface JwtSessionState {
  userJwt: string
  apiBaseUrl: string
}

function trimMiddleRounds(messages: ChatMessageWire[]): boolean {
  if (messages.length <= 4) return false
  const head = messages[0]
  const tail = messages.slice(-2)
  messages.length = 0
  messages.push(
    head,
    {
      role: 'user',
      content: '[Prior rounds omitted to shrink payload. Call ANSWER now with observed verified snippets.]',
    },
    ...tail,
  )
  return true
}

export async function precheckRateLimit(
  apiKey: string,
  userJwt: string,
  apiBaseUrl: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await unaryProtoRequest(rateLimitPath, encodeRateLimitRequest(apiKey, userJwt, defaultSearchModel), {
      baseUrl: apiBaseUrl,
      userJwt,
      signal,
      timeoutMs: 8000,
    })
  } catch (error) {
    if (
      error instanceof DevinError &&
      (error.code === 'rateLimit' || error.code === 'auth' || error.code === 'cancelled')
    ) {
      throw error
    }
  }
}

async function refreshJwtAndRetryTurn(
  cred: ResolvedCredential,
  jwtState: JwtSessionState,
  callOnce: (state: JwtSessionState) => Promise<Buffer>,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<DecodedDevstralStream> {
  invalidateUserJwt(cred.rawToken, { env })
  try {
    const refreshed = await getUserJwt(cred.rawToken, { env, signal })
    jwtState.userJwt = refreshed.userJwt
    jwtState.apiBaseUrl = refreshed.apiBaseUrl
    return decodeDevstralStream(await callOnce(jwtState))
  } catch (retryError) {
    if (retryError instanceof DevinError && retryError.code === 'auth') {
      revokePkceCredential(cred, env)
    }
    throw retryError
  }
}

export async function requestDevstralTurn(
  cred: ResolvedCredential,
  jwtState: JwtSessionState,
  systemPrompt: string,
  messages: ChatMessageWire[],
  toolsJson: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<DecodedDevstralStream> {
  const callOnce = async (state: JwtSessionState): Promise<Buffer> =>
    streamConnectRequest(
      streamPath,
      encodeDevstralRequest(cred.token, state.userJwt, systemPrompt, messages, toolsJson),
      {
        baseUrl: state.apiBaseUrl,
        userJwt: state.userJwt,
        signal,
        timeoutMs: 30_000,
      },
    )

  try {
    return decodeDevstralStream(await callOnce(jwtState))
  } catch (error) {
    if (error instanceof DevinError && error.code === 'payloadTooLarge' && trimMiddleRounds(messages)) {
      return decodeDevstralStream(await callOnce(jwtState))
    }
    if (error instanceof DevinError && error.code === 'auth') {
      return refreshJwtAndRetryTurn(cred, jwtState, callOnce, env, signal)
    }
    throw error
  }
}
