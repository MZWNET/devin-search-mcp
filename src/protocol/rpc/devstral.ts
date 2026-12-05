import { Buffer } from 'node:buffer'
import { fail } from '../../errors.ts'
import { handleStreamTrailer, readConnectFrame } from '../connect/framing.ts'
import { decodeFields, stringField } from '../protobuf/reader.ts'
import { ProtobufWriter } from '../protobuf/writer.ts'
import { encodeMetadata } from './metadata.ts'

export const streamPath = '/exa.api_server_pb.ApiServerService/GetDevstralStream'
export const rateLimitPath = '/exa.api_server_pb.ApiServerService/CheckUserMessageRateLimit'
export const defaultSearchModel = 'swe-1-7'

interface ChatToolCallWire {
  id: string
  name: string
  argsJson: string
}

export interface ChatMessageWire {
  role: 'user' | 'assistant' | 'tool'
  content: string
  call?: ChatToolCallWire
  callId?: string
}

export interface DecodedDevstralStream {
  text: string
  toolCalls: ChatToolCallWire[]
}

const roleNumber: Record<ChatMessageWire['role'], number> = {
  user: 1,
  assistant: 2,
  tool: 4,
}

function stripTrailingEos(raw: string): string {
  const trimmed = raw.trimEnd()
  return trimmed.endsWith('</s>') ? trimmed.slice(0, -'</s>'.length) : raw
}

function encodeChatMessage(role: number, content: string, call?: ChatToolCallWire, callId?: string): ProtobufWriter {
  const writer = new ProtobufWriter().varint(2, role).string(3, content)
  if (call !== undefined) {
    const tc = new ProtobufWriter().string(1, call.id).string(2, call.name).string(3, call.argsJson)
    writer.message(6, tc)
  }
  if (callId !== undefined && callId.length > 0) writer.string(7, callId)
  return writer
}

export function encodeRateLimitRequest(apiKey: string, userJwt: string, modelUid: string): Buffer {
  return new ProtobufWriter().message(1, encodeMetadata(apiKey, userJwt)).string(3, modelUid).build()
}

export function encodeDevstralRequest(
  apiKey: string,
  userJwt: string,
  systemPrompt: string,
  messages: readonly ChatMessageWire[],
  toolsJson: string,
): Buffer {
  const writer = new ProtobufWriter()
    .message(1, encodeMetadata(apiKey, userJwt))
    .message(2, encodeChatMessage(5, systemPrompt))
  for (const message of messages) {
    writer.message(2, encodeChatMessage(roleNumber[message.role], message.content, message.call, message.callId))
  }
  // api_server.proto defines field 3 of GetDevstralStreamRequest as tools_json
  return writer.string(3, toolsJson).build()
}

function tryDecodeChatToolCall(bytes: Uint8Array): ChatToolCallWire | undefined {
  try {
    const fields = decodeFields(bytes)
    const id = stringField(fields, 1) ?? ''
    const name = stringField(fields, 2) ?? ''
    const argsJson = stringField(fields, 3) ?? ''
    if (name.length > 0 && argsJson.trimStart().startsWith('{')) {
      return { id, name, argsJson }
    }
  } catch {
    // Field 3 can carry plain text on legacy gateway builds
  }
  return undefined
}

function collectStreamFrameText(payload: Buffer, toolCalls: ChatToolCallWire[]): string {
  const fields = decodeFields(payload)
  const outputChunk = stringField(fields, 2) ?? ''
  let chunkText = outputChunk

  for (const field of fields) {
    if (field.field !== 3 || field.wire !== 2 || field.bytes === undefined) continue
    const structured = tryDecodeChatToolCall(field.bytes)
    if (structured !== undefined) {
      toolCalls.push(structured)
    } else if (outputChunk.length === 0) {
      chunkText += Buffer.from(field.bytes).toString('utf8')
    }
  }
  return chunkText
}

export function decodeDevstralStream(buffer: Uint8Array, maxBytes = 1024 * 1024): DecodedDevstralStream {
  if (buffer.length > 4 * 1024 * 1024) fail('bounds', 'Devin stream byte budget exceeded.')
  const view = Buffer.from(buffer)
  let offset = 0
  let text = ''
  let trailerSeen = false
  let decodedBytes = 0
  const toolCalls: ChatToolCallWire[] = []

  while (offset < view.length) {
    if (trailerSeen) fail('protocol', 'Trailing data after Devin stream trailer.')
    const frame = readConnectFrame(view, offset, maxBytes)
    offset = frame.nextOffset
    decodedBytes += frame.payload.length
    if (decodedBytes > maxBytes) fail('bounds', 'Devin decoded stream budget exceeded.')

    if ((frame.flags & 2) !== 0) {
      trailerSeen = true
      handleStreamTrailer(frame.payload)
    } else {
      text += collectStreamFrameText(frame.payload, toolCalls)
    }
  }

  if (!trailerSeen) fail('protocol', 'Devin stream ended without a trailer.')
  return { text: stripTrailingEos(text), toolCalls }
}
