import { Readable } from 'stream'
import https from 'https'
import { resolveTokenListUrl } from '@/utils/tokenListUrl'

const fetchJsonWithRedirects = (
  url: string,
  timeoutMs: number,
  redirectsLeft = 3,
): Promise<Record<string, unknown>> => {
  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      const statusCode = response.statusCode ?? 0
      const redirectLocation = response.headers.location

      if (statusCode >= 300 && statusCode < 400 && redirectLocation) {
        if (redirectsLeft <= 0) {
          reject(new Error(`Too many redirects while fetching ${url}`))
          return
        }
        response.resume()
        const redirectedUrl = new URL(redirectLocation, url).toString()
        resolve(fetchJsonWithRedirects(redirectedUrl, timeoutMs, redirectsLeft - 1))
        return
      }

      if (statusCode < 200 || statusCode >= 300) {
        response.resume()
        reject(new Error(`Unexpected status code ${statusCode} while fetching ${url}`))
        return
      }

      const chunks: string[] = []
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => chunks.push(chunk))
      response.on('end', () => {
        try {
          resolve(JSON.parse(chunks.join('')) as Record<string, unknown>)
        } catch (error) {
          reject(error)
        }
      })
    })

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error(`Timed out after ${timeoutMs}ms while fetching ${url}`))
    })
    request.on('error', reject)
  })
}

const sources = ['ipns/tokens.uniswap.org', 'ipfs://bafybeibfuyyvx5es7eribsgd2u5m2775nhdt53dwnj6sep7ucqjo46rb6q']

if (process.env.GOAT_GATEWAY_PROBE === '1') {
  test.each(sources)(
    'live gateway returns a nonempty list for %s',
    async (source) => {
      const url = resolveTokenListUrl(source, 'https://dweb.link')!
      const body = await fetchJsonWithRedirects(url, 15000)
      expect(typeof body.name).toBe('string')
      expect(Array.isArray(body.tokens)).toBe(true)
      expect((body.tokens as unknown[]).length).toBeGreaterThan(0)
    },
    65000,
  )
} else {
  const url = 'https://fixture.invalid/list'
  afterEach(() => {
    jest.restoreAllMocks()
  })
  const reply = (statusCode: number, content = '') => {
    const response = Object.assign(Readable.from([content]), { statusCode, headers: { location: '/next' } })
    const get = jest.spyOn(https, 'get')
    get.mockImplementationOnce(((_url: string, handler: (r: typeof response) => void) => {
      handler(response)
      return { setTimeout: jest.fn(), on: jest.fn() }
    }) as unknown as typeof https.get)
    return get
  }

  test('follows a relative redirect and parses JSON offline', async () => {
    const get = reply(302)
    reply(200, '{"tokens":[{"symbol":"QAT"}]}')
    await expect(fetchJsonWithRedirects(url, 100)).resolves.toEqual({ tokens: [{ symbol: 'QAT' }] })
    expect(get.mock.calls[1][0]).toBe('https://fixture.invalid/next')
  })
  test.each([429, 503])('reports HTTP %i without treating it as success', async (code) => {
    reply(code)
    await expect(fetchJsonWithRedirects(url, 100)).rejects.toThrow(String(code))
  })
  test('reports invalid JSON', async () => {
    reply(200, '<html>')
    await expect(fetchJsonWithRedirects(url, 100)).rejects.toThrow(SyntaxError)
  })
}
