import type { ResolvedCredential } from '../../auth/credentials.ts'
import type { ChatMessageWire, DecodedDevstralStream } from '../../protocol/rpc/devstral.ts'
import type { SandboxExecutor } from '../../sandbox/commands/executor.ts'
import type { JwtSessionState } from './gateway.ts'
import type { AnswerReference } from './parser/answer.ts'
import { DevinError, fail } from '../../errors.ts'
import { checkAborted } from '../../shared/abort.ts'
import { requestDevstralTurn } from './gateway.ts'
import { parseStructuredAnswer, parseXmlAnswer } from './parser/answer.ts'
import { parseJsonWithRepair } from './parser/json-repair.ts'
import { parseToolCallFromText } from './parser/tool-call.ts'
import { buildSystemPrompt, buildToolDefinitions } from './prompt.ts'

export interface TurnState {
  references?: AnswerReference[]
  malformedRetries: number
  turnsUsed: number
}

function steerMalformed(messages: ChatMessageWire[], state: TurnState, reason: string): 'continue' {
  state.malformedRetries += 1
  if (state.malformedRetries > 2) fail('protocol', reason)
  messages.push({
    role: 'user',
    content: `${reason} Emit valid JSON for restricted_exec or ANSWER now.`,
  })
  return 'continue'
}

async function dispatchToolCall(
  name: string,
  args: Record<string, unknown>,
  callId: string,
  rawAssistantText: string,
  executor: SandboxExecutor,
  messages: ChatMessageWire[],
  candidateLimit: number,
  isFinal: boolean,
  state: TurnState,
  signal: AbortSignal,
): Promise<'continue' | 'done'> {
  if (name === 'ANSWER' || name === 'answer') {
    try {
      state.references = parseStructuredAnswer(args, candidateLimit)
      return 'done'
    } catch (error) {
      if (error instanceof DevinError && (error.code === 'protocol' || error.code === 'bounds')) {
        return steerMalformed(messages, state, error.message)
      }
      throw error
    }
  }
  if (name !== 'restricted_exec') fail('protocol', `Unsupported tool call requested by cloud: ${name}`)

  const wireCall = { id: callId, name, argsJson: JSON.stringify(args) }
  if (isFinal) {
    messages.push(
      { role: 'assistant', content: rawAssistantText, call: wireCall },
      { role: 'tool', callId, content: 'No commands executed. Budget exhausted. Call ANSWER now.' },
    )
    return 'continue'
  }

  const output = await executor.executeBatch(args, signal)
  messages.push(
    { role: 'assistant', content: rawAssistantText, call: wireCall },
    { role: 'tool', callId, content: output },
  )
  return 'continue'
}

async function processTurnResponse(
  decoded: DecodedDevstralStream,
  executor: SandboxExecutor,
  messages: ChatMessageWire[],
  candidateLimit: number,
  isFinal: boolean,
  state: TurnState,
  signal: AbortSignal,
): Promise<'continue' | 'done'> {
  if (decoded.toolCalls.length > 0) {
    const first = decoded.toolCalls[0]
    const parsedArgs = parseJsonWithRepair(first.argsJson)
    if (parsedArgs === undefined) return steerMalformed(messages, state, 'Invalid structured tool arguments.')
    return dispatchToolCall(
      first.name,
      parsedArgs,
      first.id || `call-${state.turnsUsed}`,
      decoded.text,
      executor,
      messages,
      candidateLimit,
      isFinal,
      state,
      signal,
    )
  }

  const parsed = parseToolCallFromText(decoded.text)
  if (parsed.kind === 'none') {
    state.references = parseXmlAnswer(decoded.text, candidateLimit)
    return 'done'
  }
  if (parsed.kind === 'malformed') return steerMalformed(messages, state, 'Malformed [TOOL_CALLS] JSON payload.')
  return dispatchToolCall(
    parsed.name,
    parsed.args,
    `call-${state.turnsUsed}`,
    decoded.text,
    executor,
    messages,
    candidateLimit,
    isFinal,
    state,
    signal,
  )
}

export async function runPlanningLoop(
  cred: ResolvedCredential,
  jwtState: JwtSessionState,
  executor: SandboxExecutor,
  messages: ChatMessageWire[],
  maxTurns: number,
  candidateLimit: number,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<TurnState> {
  const toolsJson = buildToolDefinitions(candidateLimit, true)
  const finalToolsJson = buildToolDefinitions(candidateLimit, false)
  const state: TurnState = { malformedRetries: 0, turnsUsed: 0 }

  for (let turn = 0; turn <= maxTurns; turn++) {
    checkAborted(signal)
    const isFinal = turn >= maxTurns
    const systemPrompt = buildSystemPrompt(maxTurns, candidateLimit, turn, isFinal)
    state.turnsUsed = turn + 1

    const decoded = await requestDevstralTurn(
      cred,
      jwtState,
      systemPrompt,
      messages,
      isFinal ? finalToolsJson : toolsJson,
      env,
      signal,
    )
    const handled = await processTurnResponse(decoded, executor, messages, candidateLimit, isFinal, state, signal)
    if (handled === 'done') break
  }
  return state
}
