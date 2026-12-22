import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { Client } from '@modelcontextprotocol/client'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { describe, expect, it } from 'vitest'
import { createCli } from '../src/cli.ts'
import { ProtobufWriter } from '../src/protocol/protobuf/writer.ts'
import { jwtPath } from '../src/protocol/rpc/auth.ts'
import { rateLimitPath, streamPath } from '../src/protocol/rpc/devstral.ts'
import { webSearchPath } from '../src/protocol/rpc/metadata.ts'
import { connectOkResponse, useMockGateway, useTempDirs } from './helpers.ts'

const execFileAsync = promisify(execFile)
const cliPath = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const makeTempDir = useTempDirs()
const startMockGateway = useMockGateway()

describe('cli & MCP server integration', () => {
  it('prints valid MCP config and exposes only devin_code_search and devin_web_search', async () => {
    const { stdout } = await execFileAsync(process.execPath, [cliPath, 'mcp', '--print-config'])
    const config = JSON.parse(stdout) as { mcpServers: { 'devin-search-mcp': { command: string; args: string[] } } }
    expect(config.mcpServers['devin-search-mcp'].args).toContain('mcp')

    const statusRun = await createCli().run(['status'])
    expect(statusRun.exitCode).toBe(0)

    const ws = makeTempDir('devin-e2e-ws-')
    const cacheDir = makeTempDir('devin-e2e-cache-')
    fs.writeFileSync(path.join(ws, 'app.ts'), 'export const greeting = "hello mcp"\n')

    let gatewayRequests = 0
    const baseUrl = await startMockGateway((req, _body, res) => {
      gatewayRequests += 1
      if (req.url === jwtPath) {
        res
          .writeHead(200, { 'content-encoding': 'gzip' })
          .end(gzipSync(new ProtobufWriter().string(1, 'jwt-e2e').build()))
      } else if (req.url === rateLimitPath) {
        res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(new ProtobufWriter().varint(1, 1).build()))
      } else if (req.url === streamPath) {
        const answer =
          '[TOOL_CALLS]answer[ARGS]{"answer":"<ANSWER><file path=\\"/codebase/app.ts\\"><range>1</range></file></ANSWER>"}'
        res.writeHead(200).end(connectOkResponse(new ProtobufWriter().string(2, answer).build()))
      } else if (req.url === webSearchPath) {
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(
            JSON.stringify({ results: [{ url: 'https://devin.ai', title: 'Devin', snippet: 'AI software engineer' }] }),
          )
      } else {
        res.writeHead(404).end()
      }
    })

    const testEnv: Record<string, string> = {
      ...getDefaultEnvironment(),
      DEVIN_API_KEY: 'sk-e2e-token',
      DEVIN_API_BASE: baseUrl,
      XDG_CACHE_HOME: cacheDir,
    }
    delete testEnv.DEVIN_SEARCH_WORKSPACE
    delete testEnv.CLERC_MCP

    const client = new Client({ name: 'test-client', version: '0.0.0' })
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cliPath, 'mcp'],
        env: testEnv,
      }),
    )

    try {
      const { tools } = await client.listTools()
      expect(tools.map(tool => tool.name)).toEqual(['devin_code_search', 'devin_web_search'])
      expect(tools.every(tool => tool.annotations?.readOnlyHint === true)).toBe(true)

      const codeTool = tools.find(tool => tool.name === 'devin_code_search')
      const props = codeTool?.inputSchema.properties as Record<string, Record<string, unknown>> | undefined
      expect(codeTool?.inputSchema.required).toEqual(['query', 'projectPath'])
      expect(props?.query).toMatchObject({ type: 'string', minLength: 1, maxLength: 8192 })
      expect(props?.projectPath).toEqual({
        type: 'string',
        minLength: 1,
        description: 'Absolute path to target repository root',
      })
      expect(Object.keys(props ?? {})).toEqual([
        'query',
        'projectPath',
        'subPath',
        'treeDepth',
        'maxTurns',
        'maxResults',
        'excludePaths',
      ])

      const missingResult = await client.callTool({
        name: 'devin_code_search',
        arguments: { query: 'greeting export' },
      })
      expect(missingResult.isError).toBe(true)
      expect((missingResult.content[0] as { text: string }).text).toContain('projectPath')
      expect(gatewayRequests).toBe(0)

      const relativeResult = await client.callTool({
        name: 'devin_code_search',
        arguments: { query: 'greeting export', projectPath: '.' },
      })
      expect(relativeResult.isError).toBe(true)
      expect((relativeResult.content[0] as { text: string }).text).toContain('absolute path')
      expect(gatewayRequests).toBe(0)

      const codeResult = await client.callTool({
        name: 'devin_code_search',
        arguments: { query: 'greeting export', projectPath: ws },
      })
      expect(codeResult.isError).toBe(false)
      expect((codeResult.content[0] as { text: string }).text).toContain('export const greeting = "hello mcp"')

      const webResult = await client.callTool({
        name: 'devin_web_search',
        arguments: { query: 'Devin AI' },
      })
      expect(webResult.isError).toBe(false)
      expect((webResult.content[0] as { text: string }).text).toContain('https://devin.ai')

      const cliResult = await execFileAsync(process.execPath, [cliPath, 'code', 'greeting export'], {
        cwd: ws,
        env: testEnv,
      })
      expect(cliResult.stdout).toContain('export const greeting = "hello mcp"')
    } finally {
      await client.close()
    }
  })
})
