import type { Buffer } from 'node:buffer'
import { fail } from '../../errors.ts'
import { nonEmpty } from '../../shared/text.ts'
import { decodeFields, stringField } from '../protobuf/reader.ts'
import { ProtobufWriter } from '../protobuf/writer.ts'
import { encodeMetadata } from './metadata.ts'

export const jwtPath = '/exa.auth_pb.AuthService/GetUserJwt'

export function encodeJwtRequest(apiKey: string): Buffer {
  return new ProtobufWriter().message(1, encodeMetadata(apiKey)).build()
}

export function decodeJwtResponse(payload: Uint8Array): { userJwt: string; customApiServerUrl?: string } {
  const fields = decodeFields(payload)
  const userJwt = nonEmpty(stringField(fields, 1)) ?? ''
  if (userJwt.length === 0 || userJwt.length > 16_384) fail('protocol', 'Devin GetUserJwt returned no valid JWT.')
  const customUrl = nonEmpty(stringField(fields, 2))
  return { userJwt, ...(customUrl === undefined ? {} : { customApiServerUrl: customUrl }) }
}
