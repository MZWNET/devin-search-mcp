import { describe, expect, it } from 'vitest'
import { getUserJwt, invalidateUserJwt } from '../../src/auth/jwt-cache.ts'
import { ProtobufWriter } from '../../src/protocol/protobuf/writer.ts'
import { useMockGateway, useTempDirs } from '../helpers.ts'

const makeTempDir = useTempDirs()
const startMockGateway = useMockGateway()

describe('jwt disk cache', () => {
  it('exchanges user JWT once, stores customApiServerUrl, and reuses disk cache', async () => {
    const cacheRoot = makeTempDir('devin-jwt-cache-')
    let calls = 0
    const baseUrl = await startMockGateway((_req, _body, res) => {
      calls += 1
      const body = new ProtobufWriter()
        .string(1, 'eyJhbGciOiJub25lIn0.eyJleHAiOjQxMDI0NDQ4MDB9.sig')
        .string(2, 'https://tenant.devin.example')
        .build()
      res.writeHead(200, { 'content-type': 'application/proto' })
      res.end(body)
    })
    const env = { XDG_CACHE_HOME: cacheRoot, DEVIN_API_BASE: baseUrl }

    const first = await getUserJwt('raw-session-token', { env })
    expect(first.userJwt).toContain('eyJ')
    expect(calls).toBe(1)

    const second = await getUserJwt('raw-session-token', { env })
    expect(second.userJwt).toBe(first.userJwt)
    expect(calls).toBe(1)

    invalidateUserJwt('raw-session-token', { env })
    await getUserJwt('raw-session-token', { env })
    expect(calls).toBe(2)
  })

  it('honors customApiServerUrl when DEVIN_API_BASE is unset', async () => {
    const cacheRoot = makeTempDir('devin-jwt-tenant-')
    const baseUrl = await startMockGateway((_req, _body, res) => {
      const body = new ProtobufWriter()
        .string(1, 'eyJhbGciOiJub25lIn0.eyJleHAiOjQxMDI0NDQ4MDB9.sig')
        .string(2, 'https://tenant.custom.devin.ai/v1')
        .build()
      res.writeHead(200, { 'content-type': 'application/proto' })
      res.end(body)
    })

    const result = await getUserJwt('tenant-token', {
      baseUrl,
      env: { XDG_CACHE_HOME: cacheRoot },
    })
    expect(result.apiBaseUrl).toBe('https://tenant.custom.devin.ai')
  })
})
