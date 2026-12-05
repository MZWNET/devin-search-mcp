import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach } from 'vitest'
import { frameConnectMessage } from '../src/protocol/connect/framing.ts'

export function useTempDirs(): (prefix: string) => string {
  const dirs: string[] = []
  afterEach(() => {
    while (dirs.length > 0) {
      fs.rmSync(dirs.pop()!, { recursive: true, force: true })
    }
  })
  return (prefix: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
    dirs.push(dir)
    return dir
  }
}

async function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array))
  const raw = Buffer.concat(chunks)
  return req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw
}

export function useMockGateway(): (
  handler: (req: IncomingMessage, body: Buffer, res: ServerResponse) => void,
) => Promise<string> {
  const servers: Array<ReturnType<typeof createServer>> = []
  afterEach(() => {
    while (servers.length > 0) servers.pop()!.close()
  })
  return async handler => {
    const server = createServer((req, res) => {
      void readRequestBody(req).then(body => handler(req, body, res))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    servers.push(server)
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
}

export function connectTrailerFrame(payload: Record<string, unknown> = {}): Buffer {
  const trailer = Buffer.from(JSON.stringify(payload), 'utf8')
  const header = Buffer.alloc(5)
  header[0] = 2
  header.writeUInt32BE(trailer.length, 1)
  return Buffer.concat([header, trailer])
}

export function connectOkResponse(chunk: Buffer): Buffer {
  return Buffer.concat([frameConnectMessage(chunk), connectTrailerFrame()])
}

export function createSampleWorkspace(makeTempDir: (prefix: string) => string): string {
  const dir = makeTempDir('devin-sandbox-')
  fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'ignored_dir'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.gitignore'), 'ignored_dir/\n*.log\n!keep.log\n')
  fs.writeFileSync(path.join(dir, '.env'), 'DEVIN_SECRET=super_secret_token\n')
  fs.writeFileSync(
    path.join(dir, 'src', 'auth', 'session.ts'),
    'export function verifySessionToken(token: string): boolean {\n  return token.length > 0\n}\n',
  )
  fs.writeFileSync(path.join(dir, 'ignored_dir', 'skip.ts'), 'verifySessionToken("never_see_this")\n')
  fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'verifySessionToken("vendor")\n')
  fs.writeFileSync(path.join(dir, 'keep.log'), 'negated ignore file\n')
  fs.writeFileSync(path.join(dir, 'drop.log'), 'ignored log file\n')
  fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'src', 'leak.txt'))
  return dir
}
