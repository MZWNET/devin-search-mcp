import { describe, expect, it } from 'vitest'
import { DevinError } from '../../../src/errors.ts'
import { webSearchPath } from '../../../src/protocol/rpc/metadata.ts'
import { webSearch } from '../../../src/search/web/web-search.ts'
import { useMockGateway } from '../../helpers.ts'

const startMockGateway = useMockGateway()

describe('webSearch', () => {
  it('filters unsafe URLs, redacts credentials, and reports 429 rate limits clearly', async () => {
    let return429 = false
    const baseUrl = await startMockGateway((req, _body, res) => {
      if (req.url !== webSearchPath) {
        res.writeHead(404).end()
        return
      }
      if (return429) {
        res.writeHead(429).end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          results: [
            { url: 'ftp://bad.example/file', title: 'Bad protocol' },
            { url: 'https://user:pass@bad.example', title: 'Embedded auth' },
            { url: 'https://docs.example.dev/guide', title: 'Guide', snippet: 'Using token sk-web-secret safely' },
          ],
        }),
      )
    })

    const ok = await webSearch({
      query: 'clerc v2',
      credentialOptions: { env: { DEVIN_API_KEY: 'sk-web-secret', DEVIN_API_BASE: baseUrl } },
    })
    expect(ok.sources).toEqual([
      { url: 'https://docs.example.dev/guide', title: 'Guide', snippet: 'Using token [redacted] safely' },
    ])

    return429 = true
    await expect(
      webSearch({
        query: 'clerc v2',
        credentialOptions: { env: { DEVIN_API_KEY: 'sk-web-secret', DEVIN_API_BASE: baseUrl } },
      }),
    ).rejects.toThrowError(DevinError)
  })
})
