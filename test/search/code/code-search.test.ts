import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { DevinError } from '../../../src/errors.ts'
import { ProtobufWriter } from '../../../src/protocol/protobuf/writer.ts'
import { jwtPath } from '../../../src/protocol/rpc/auth.ts'
import { rateLimitPath, streamPath } from '../../../src/protocol/rpc/devstral.ts'
import { codeSearch } from '../../../src/search/code/code-search.ts'
import { connectOkResponse, useMockGateway, useTempDirs } from '../../helpers.ts'

const makeTempDir = useTempDirs()
const startMockGateway = useMockGateway()

describe('codeSearch', () => {
  it('executes multi-turn planning, verifies XML answers, demotes noise/tests/lockfiles, and redacts secrets', async () => {
    const ws = makeTempDir('devin-code-rank-')
    const cacheDir = makeTempDir('devin-cache-rank-')
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true })
    fs.mkdirSync(path.join(ws, 'test'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
    fs.writeFileSync(path.join(ws, 'test', 'auth.test.ts'), 'expect(authenticateToken("x")).toBe(false)\n')
    fs.writeFileSync(
      path.join(ws, 'src', 'auth.ts'),
      'export function authenticateToken(secret: string): boolean {\n  return secret.startsWith("devin")\n}\n',
    )

    let streamTurn = 0
    const baseUrl = await startMockGateway((req, _body, res) => {
      if (req.url === jwtPath) {
        res.writeHead(200, { 'content-type': 'application/proto', 'content-encoding': 'gzip' })
        res.end(gzipSync(new ProtobufWriter().string(1, 'jwt-secret-value').build()))
        return
      }
      if (req.url === rateLimitPath) {
        res.writeHead(200, { 'content-type': 'application/proto', 'content-encoding': 'gzip' })
        res.end(gzipSync(new ProtobufWriter().varint(1, 1).build()))
        return
      }
      if (req.url === streamPath) {
        streamTurn += 1
        res.writeHead(200, { 'content-type': 'application/connect+proto' })
        if (streamTurn === 1) {
          const msg = new ProtobufWriter()
            .string(
              2,
              '[TOOL_CALLS]restricted_exec[ARGS]{"command1":{"type":"rg","pattern":"authenticateToken","path":"/codebase"}}',
            )
            .build()
          res.end(connectOkResponse(msg))
        } else {
          const xml =
            '<ANSWER><file path="/codebase/pnpm-lock.yaml"><range>1-1</range></file><file path="/codebase/test/auth.test.ts"><range>1-1</range></file><file path="/codebase/src/auth.ts"><range>1-3</range></file></ANSWER>'
          const call = JSON.stringify({ answer: `${xml} devin-session-token$raw-secret` })
          res.end(connectOkResponse(new ProtobufWriter().string(2, `[TOOL_CALLS]answer[ARGS]${call}`).build()))
        }
        return
      }
      res.writeHead(404).end()
    })

    const result = await codeSearch({
      query: 'where token authentication happens',
      projectPath: ws,
      credentialOptions: {
        env: { DEVIN_API_KEY: 'raw-secret', DEVIN_API_BASE: baseUrl, XDG_CACHE_HOME: cacheDir },
      },
    })

    expect(result.files.map(file => file.relativePath)).toEqual(['src/auth.ts', 'test/auth.test.ts', 'pnpm-lock.yaml'])
    expect(result.content).not.toContain('raw-secret')
    expect(result.content).not.toContain('jwt-secret-value')
    expect(result.content).toContain('[meta] turns=2, files=3/3,')
    expect(result.content).toContain('1: export function authenticateToken')
  })

  it('gives the model a follow-up turn to emit answer after refusing restricted_exec past maxTurns', async () => {
    const ws = makeTempDir('devin-code-budget-')
    const cacheDir = makeTempDir('devin-cache-budget-')
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'src', 'entry.ts'), 'export const entry = true\n')

    let streamTurn = 0
    const baseUrl = await startMockGateway((req, _body, res) => {
      if (req.url === jwtPath) {
        res.writeHead(200).end(new ProtobufWriter().string(1, 'jwt-budget').build())
        return
      }
      if (req.url === rateLimitPath) {
        res.writeHead(200).end(new ProtobufWriter().varint(1, 1).build())
        return
      }
      if (req.url === streamPath) {
        streamTurn += 1
        res.writeHead(200, { 'content-type': 'application/connect+proto' })
        if (streamTurn <= 2) {
          const msg = new ProtobufWriter()
            .string(
              2,
              '[TOOL_CALLS]restricted_exec[ARGS]{"command1":{"type":"readfile","file":"/codebase/src/entry.ts","start_line":1,"end_line":5}}',
            )
            .build()
          res.end(connectOkResponse(msg))
        } else {
          const call = JSON.stringify({
            answer: '<ANSWER><file path="/codebase/src/entry.ts"><range>1-1</range></file></ANSWER>',
          })
          res.end(connectOkResponse(new ProtobufWriter().string(2, `[TOOL_CALLS]answer[ARGS]${call}`).build()))
        }
        return
      }
      res.writeHead(404).end()
    })

    const result = await codeSearch({
      query: 'find entry constant',
      projectPath: ws,
      maxTurns: 1,
      credentialOptions: {
        env: { DEVIN_API_KEY: 'budget-secret', DEVIN_API_BASE: baseUrl, XDG_CACHE_HOME: cacheDir },
      },
    })

    expect(result.turnsUsed).toBe(3)
    expect(result.files.map(file => file.relativePath)).toEqual(['src/entry.ts'])
  })

  it('rejects the filesystem root before enumerating files or calling a gateway', async () => {
    const fsRoot = path.parse(process.cwd()).root
    const error: unknown = await codeSearch({
      query: 'test',
      projectPath: fsRoot,
      credentialOptions: { env: {}, homeDir: makeTempDir('devin-empty-home-') },
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(DevinError)
    expect(error).toMatchObject({ code: 'path' })
  })
})
