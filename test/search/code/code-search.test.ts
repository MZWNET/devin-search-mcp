import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeFields, repeatedMessageFields, varintField } from '../../../src/protocol/protobuf/reader.ts'
import { ProtobufWriter } from '../../../src/protocol/protobuf/writer.ts'
import { jwtPath } from '../../../src/protocol/rpc/auth.ts'
import { rateLimitPath, streamPath } from '../../../src/protocol/rpc/devstral.ts'
import { embeddingsPath, mQueryPath } from '../../../src/protocol/rpc/rerank.ts'
import { codeSearch } from '../../../src/search/code/code-search.ts'
import { connectOkResponse, useMockGateway, useTempDirs } from '../../helpers.ts'

const makeTempDir = useTempDirs()
const startMockGateway = useMockGateway()

describe('codeSearch with cloud semantic reranking', () => {
  it('promotes semantically relevant files via GetMQuery and redacts secret tokens', async () => {
    const ws = makeTempDir('devin-code-mquery-')
    const cacheDir = makeTempDir('devin-cache-mquery-')
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(ws, 'src', 'noise.ts'),
      'export function unrelatedHelper(): string {\n  return "ok"\n}\n',
    )
    fs.writeFileSync(
      path.join(ws, 'src', 'auth.ts'),
      'export function authenticateToken(secret: string): boolean {\n  return secret.startsWith("devin")\n}\n',
    )

    let streamTurn = 0
    const baseUrl = await startMockGateway((req, _body, res) => {
      if (req.url === jwtPath) {
        res.writeHead(200, { 'content-type': 'application/proto' })
        res.end(new ProtobufWriter().string(1, 'jwt-secret-value').build())
        return
      }
      if (req.url === rateLimitPath) {
        res.writeHead(200, { 'content-type': 'application/proto' })
        res.end(new ProtobufWriter().varint(1, 1).build())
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
          // Intentionally place noise.ts first so GetMQuery must promote auth.ts
          const answerArgs = JSON.stringify({
            files: [
              { path: '/codebase/src/noise.ts', ranges: [{ start: 1, end: 3 }] },
              { path: '/codebase/src/auth.ts', ranges: [{ start: 1, end: 3 }] },
            ],
          })
          res.end(
            connectOkResponse(
              new ProtobufWriter().string(2, `[TOOL_CALLS]ANSWER${answerArgs} devin-session-token$raw-secret`).build(),
            ),
          )
        }
        return
      }
      if (req.url === mQueryPath) {
        const batch = new ProtobufWriter()
          .message(1, new ProtobufWriter().varint(1, 1).float32(2, 0.12))
          .message(1, new ProtobufWriter().varint(1, 1).float32(2, 0.94))
        res.writeHead(200, { 'content-type': 'application/proto' })
        res.end(new ProtobufWriter().message(1, batch).build())
        return
      }
      res.writeHead(404).end()
    })

    const result = await codeSearch({
      query: 'where token authentication happens',
      projectPath: ws,
      rerank: 'auto',
      credentialOptions: {
        env: { DEVIN_API_KEY: 'raw-secret', DEVIN_API_BASE: baseUrl, XDG_CACHE_HOME: cacheDir },
      },
    })

    expect(result.rerankEngine).toBe('mquery')
    expect(result.files.map(file => file.relativePath)).toEqual(['src/auth.ts', 'src/noise.ts'])
    expect(result.content).not.toContain('raw-secret')
    expect(result.content).not.toContain('jwt-secret-value')
    expect(result.content).toContain('rerank=mquery')
  })

  it('falls back from GetMQuery to GetEmbeddings and then to local ranking when cloud rerankers fail', async () => {
    const ws = makeTempDir('devin-code-emb-')
    const cacheDir = makeTempDir('devin-cache-emb-')
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'src', 'first.ts'), 'export const first = 1\n')
    fs.writeFileSync(path.join(ws, 'src', 'second.ts'), 'export const second = 2\n')

    let failEmbeddings = false
    const baseUrl = await startMockGateway((req, body, res) => {
      if (req.url === jwtPath) {
        res.writeHead(200).end(new ProtobufWriter().string(1, 'jwt-emb').build())
        return
      }
      if (req.url === rateLimitPath) {
        res.writeHead(200).end(new ProtobufWriter().varint(1, 1).build())
        return
      }
      if (req.url === streamPath) {
        const answer =
          '[TOOL_CALLS]ANSWER{"files":[{"path":"/codebase/src/first.ts","ranges":[{"start":1,"end":1}]},{"path":"/codebase/src/second.ts","ranges":[{"start":1,"end":1}]}]}'
        res.writeHead(200).end(connectOkResponse(new ProtobufWriter().string(2, answer).build()))
        return
      }
      if (req.url === mQueryPath) {
        res.writeHead(500).end()
        return
      }
      if (req.url === embeddingsPath) {
        if (failEmbeddings) {
          res.writeHead(500).end()
          return
        }
        const vec = (a: number, b: number): Buffer => {
          const buf = Buffer.allocUnsafe(8)
          buf.writeFloatLE(a, 0)
          buf.writeFloatLE(b, 4)
          return buf
        }
        const reqInner = repeatedMessageFields(decodeFields(body), 1)[0]
        const isQuery = reqInner !== undefined && varintField(reqInner, 3) === 2
        const inner = new ProtobufWriter()
        if (isQuery) {
          inner.message(1, new ProtobufWriter().bytes(1, vec(1, 0)))
        } else {
          inner.message(1, new ProtobufWriter().bytes(1, vec(0, 1)))
          inner.message(1, new ProtobufWriter().bytes(1, vec(0.95, 0.05)))
        }
        res.writeHead(200).end(new ProtobufWriter().message(1, inner).build())
        return
      }
      res.writeHead(404).end()
    })

    const embResult = await codeSearch({
      query: 'find second',
      projectPath: ws,
      credentialOptions: { env: { DEVIN_API_KEY: 'emb-secret', DEVIN_API_BASE: baseUrl, XDG_CACHE_HOME: cacheDir } },
    })
    expect(embResult.rerankEngine).toBe('embeddings')
    expect(embResult.files.map(f => f.relativePath)).toEqual(['src/second.ts', 'src/first.ts'])

    failEmbeddings = true
    const localResult = await codeSearch({
      query: 'find second',
      projectPath: ws,
      credentialOptions: { env: { DEVIN_API_KEY: 'emb-secret', DEVIN_API_BASE: baseUrl, XDG_CACHE_HOME: cacheDir } },
    })
    expect(localResult.rerankEngine).toBe('local')
    expect(localResult.files).toHaveLength(2)
  })
})
