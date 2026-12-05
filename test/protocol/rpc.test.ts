import { describe, expect, it } from 'vitest'
import { decodeFields, stringField } from '../../src/protocol/protobuf/reader.ts'
import { ProtobufWriter } from '../../src/protocol/protobuf/writer.ts'
import { decodeJwtResponse, encodeJwtRequest } from '../../src/protocol/rpc/auth.ts'
import { encodeDevstralRequest } from '../../src/protocol/rpc/devstral.ts'

describe('devin protocol messages', () => {
  it('encodes toolsJson on field 3 of GetDevstralStreamRequest', () => {
    const req = encodeDevstralRequest(
      'devin-session-token$abc',
      'jwt-1',
      'sys',
      [{ role: 'user', content: 'hi' }],
      '[{"type":"function"}]',
    )
    const fields = decodeFields(req)
    expect(stringField(fields, 3)).toBe('[{"type":"function"}]')
  })

  it('encodes GetUserJwtRequest and decodes JWT plus optional customApiServerUrl', () => {
    const req = encodeJwtRequest('devin-session-token$abc')
    const reqFields = decodeFields(req)
    expect(reqFields[0]?.field).toBe(1)
    expect(stringField(decodeFields(reqFields[0].bytes ?? new Uint8Array()), 3)).toBe('devin-session-token$abc')

    const basic = decodeJwtResponse(new ProtobufWriter().string(1, 'jwt-basic').build())
    expect(basic).toEqual({ userJwt: 'jwt-basic' })

    const routed = decodeJwtResponse(
      new ProtobufWriter().string(1, 'jwt-routed').string(2, 'https://tenant.example.com').build(),
    )
    expect(routed).toEqual({ userJwt: 'jwt-routed', customApiServerUrl: 'https://tenant.example.com' })
  })
})
