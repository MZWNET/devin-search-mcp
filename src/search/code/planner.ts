import type { ResolvedCredential } from '../../auth/credentials.ts'
import type { ChatMessageWire, DecodedDevstralStream } from '../../protocol/rpc/devstral.ts'
import type { SandboxExecutor } from '../../sandbox/commands/executor.ts'
import type { JwtSessionState } from './gateway.ts'
import type { AnswerReference } from './parser/answer.ts'
import { DevinError, fail } from '../../errors.ts'
import { checkAborted } from '../../shared/abort.ts'
import { requestDevstralTurn } from './gateway.ts'
import { maxAnswerFiles, parseStructuredAnswer, parseXmlAnswer } from './parser/answer.ts'
import { parseJsonWithRepair } from './parser/json-repair.ts'
import { parseToolCallFromText } from './parser/tool-call.ts'
import { buildSystemPrompt, buildToolDefinitions } from './prompt.ts'

export interface TurnState {
  references?: AnswerReference[]
  malformedRetries: number
  execTurnsUsed: number
  refusedFinalExec: boolean
  turnsUsed: number
}

interface PlanningContext {
  executor: SandboxExecutor
  messages: ChatMessageWire[]
  maxTurns: number
  state: TurnState
  signal: AbortSignal
}

interface ParsedCloudCall {
  name: string
  args: Record<string, unknown>
  id: string
  assistantText: string
}

function steerMalformed(messages: ChatMessageWire[], state: TurnState, reason: string): 'continue' {
  state.malformedRetries += 1
  if (state.malformedRetries > 2) fail('protocol', reason)
  messages.push({
    role: 'user',
    content: `${reason} Re-issue a valid JSON call for restricted_exec or answer now.`,
  })
  return 'continue'
}

async function dispatchToolCall(
  ctx: PlanningContext,
  call: ParsedCloudCall,
  isFinal: boolean,
): Promise<'continue' | 'done'> {
  const { executor, messages, maxTurns, state, signal } = ctx
  if (call.name === 'ANSWER' || call.name === 'answer') {
    try {
      state.references = parseStructuredAnswer(call.args, maxAnswerFiles)
      return 'done'
    } catch (error) {
      if (error instanceof DevinError && (error.code === 'protocol' || error.code === 'bounds')) {
        return steerMalformed(messages, state, error.message)
      }
      throw error
    }
  }
  if (call.name !== 'restricted_exec') fail('protocol', `Unsupported tool call requested by cloud: ${call.name}`)

  const wireCall = { id: call.id, name: call.name, argsJson: JSON.stringify(call.args) }
  if (isFinal) {
    if (state.refusedFinalExec) {
      fail('bounds', 'Code search exhausted its command budget before returning a final answer.')
    }
    state.refusedFinalExec = true
    messages.push(
      { role: 'assistant', content: call.assistantText, call: wireCall },
      {
        role: 'tool',
        callId: call.id,
        content: 'No commands executed. Budget exhausted. Call the answer tool now with <ANSWER>...</ANSWER>.',
      },
    )
    return 'continue'
  }

  const output = await executor.executeBatch(call.args, signal)
  state.execTurnsUsed += 1
  messages.push(
    { role: 'assistant', content: call.assistantText, call: wireCall },
    { role: 'tool', callId: call.id, content: output },
  )
  if (state.execTurnsUsed >= maxTurns) {
    messages.push({
      role: 'user',
      content: 'You have no turns left. Now you MUST provide your final ANSWER using the answer tool.',
    })
  }
  return 'continue'
}

async function processTurnResponse(
  ctx: PlanningContext,
  decoded: DecodedDevstralStream,
  isFinal: boolean,
): Promise<'continue' | 'done'> {
  const { messages, state } = ctx
  if (decoded.toolCalls.length > 0) {
    const first = decoded.toolCalls[0]
    const parsedArgs = parseJsonWithRepair(first.argsJson)
    if (parsedArgs === undefined) return steerMalformed(messages, state, 'Invalid structured tool arguments.')
    return dispatchToolCall(
      ctx,
      {
        name: first.name,
        args: parsedArgs,
        id: first.id || `call-${state.turnsUsed}`,
        assistantText: decoded.text,
      },
      isFinal,
    )
  }

  const parsed = parseToolCallFromText(decoded.text)
  if (parsed.kind === 'none') {
    state.references = parseXmlAnswer(decoded.text, maxAnswerFiles)
    return 'done'
  }
  if (parsed.kind === 'malformed') return steerMalformed(messages, state, 'Malformed [TOOL_CALLS] JSON payload.')
  return dispatchToolCall(
    ctx,
    {
      name: parsed.name,
      args: parsed.args,
      id: `call-${state.turnsUsed}`,
      assistantText: decoded.text,
    },
    isFinal,
  )
}

export async function runPlanningLoop(
  cred: ResolvedCredential,
  jwtState: JwtSessionState,
  executor: SandboxExecutor,
  messages: ChatMessageWire[],
  maxTurns: number,
  maxResults: number,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<TurnState> {
  const toolsJson = buildToolDefinitions(true)
  const finalToolsJson = buildToolDefinitions(false)
  const state: TurnState = { malformedRetries: 0, execTurnsUsed: 0, refusedFinalExec: false, turnsUsed: 0 }
  const ctx: PlanningContext = { executor, messages, maxTurns, state, signal }

  for (let step = 0; step < maxTurns + 3; step++) {
    checkAborted(signal)
    const isFinal = state.execTurnsUsed >= maxTurns
    const systemPrompt = buildSystemPrompt(maxTurns, maxResults, state.execTurnsUsed, isFinal)
    state.turnsUsed = step + 1

    const decoded = await requestDevstralTurn(
      cred,
      jwtState,
      systemPrompt,
      messages,
      isFinal ? finalToolsJson : toolsJson,
      env,
      signal,
    )
    const handled = await processTurnResponse(ctx, decoded, isFinal)
    if (handled === 'done') break
  }
  return state
}
