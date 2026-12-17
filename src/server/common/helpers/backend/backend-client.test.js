import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'

const mocks = vi.hoisted(() => ({ traceId: null }))

vi.mock('@defra/hapi-tracing', () => ({ getTraceId: () => mocks.traceId }))
vi.mock(
  '#/server/common/helpers/backend/access-tokens.js',
  async (original) => ({
    ...(await original()),
    getAccessToken: vi.fn(async () => 'staff-token')
  })
)

const { buildUrl, getJson, getStream } = await import('./backend-client.js')

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

const createLogger = () => ({ debug: vi.fn(), warn: vi.fn(), error: vi.fn() })

describe('Backend API client', () => {
  let fetchMock

  beforeEach(() => {
    config.set('authentication.mode', 'workforce')
    config.set('backendServices.referenceData.url', 'https://backend.test/rds')
    config.set('backendServices.referenceData.scope', 'api://rds/.default')
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    mocks.traceId = null
    config.set('authentication.mode', 'mock')
    config.set('backendServices.referenceData.url', null)
    config.set('backendServices.referenceData.scope', null)
  })

  test('builds the URL without trailing slashes or empty query values', () => {
    const url = buildUrl('https://backend.test/rds//', '/vessels', {
      query: 'achil',
      status: ['active', 'inactive'],
      empty: '',
      missing: undefined,
      none: null
    })

    expect(url.href).toBe(
      'https://backend.test/rds/vessels?query=achil&status=active&status=inactive'
    )
  })

  test('sends the bearer token and the request trace id', async () => {
    mocks.traceId = 'trace-123'
    fetchMock.mockResolvedValue(json({ ok: true }))

    expect(await getJson({}, 'referenceData', '/vessels')).toEqual({
      ok: true
    })
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      accept: 'application/json',
      authorization: 'Bearer staff-token',
      'x-cdp-request-id': 'trace-123'
    })
  })

  test.each([
    [400, 400, 'warn'],
    [401, 502, 'error'],
    [403, 403, 'warn'],
    [404, 404, 'warn'],
    [409, 409, 'warn'],
    [422, 422, 'warn'],
    [500, 502, 'error'],
    [503, 503, 'error']
  ])(
    'maps a %i response to a %i error and logs it at %s level',
    async (status, expected, level) => {
      fetchMock.mockResolvedValue(
        json({ error: { code: 'some_code' } }, status)
      )
      const logger = createLogger()

      await expect(
        getJson({ logger }, 'referenceData', '/vessels')
      ).rejects.toMatchObject({
        output: { statusCode: expected },
        data: { status, code: 'some_code' }
      })
      // logError writes (errorObject, message); the others write (message)
      expect(JSON.stringify(logger[level].mock.calls)).toContain(
        '[BACKEND-API][REFERENCE-DATA][getJson][FAILURE]'
      )
    }
  )

  test('reads the Catch Recording error code and tolerates a body that is not JSON', async () => {
    config.set('backendServices.catchRecording.url', 'https://backend.test/crs')
    config.set('backendServices.catchRecording.scope', 'api://crs/.default')
    fetchMock
      .mockResolvedValueOnce(json({ code: 'SEARCH_TERM_TOO_SHORT' }, 400))
      .mockResolvedValueOnce(new Response('<html>', { status: 400 }))

    try {
      await expect(
        getJson({}, 'catchRecording', '/v1/admin/catch-records')
      ).rejects.toMatchObject({ data: { code: 'SEARCH_TERM_TOO_SHORT' } })
      await expect(
        getJson({}, 'catchRecording', '/v1/admin/catch-records')
      ).rejects.toMatchObject({ data: { status: 400, code: null } })
    } finally {
      config.set('backendServices.catchRecording.url', null)
      config.set('backendServices.catchRecording.scope', null)
    }
  })

  test('treats an unreadable success body as the service being unavailable', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }))

    await expect(
      getJson({}, 'referenceData', '/vessels')
    ).rejects.toMatchObject({ output: { statusCode: 503 } })
  })

  test('refuses to call a service that is not configured', async () => {
    config.set('backendServices.referenceData.scope', null)

    await expect(
      getJson({}, 'referenceData', '/vessels')
    ).rejects.toMatchObject({ output: { statusCode: 500 } })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('raises the service error for a failed streamed download', async () => {
    fetchMock.mockResolvedValue(json({ error: { code: 'forbidden' } }, 403))

    await expect(
      getStream({}, 'referenceData', '/vessels', { format: 'csv' }, 'text/csv')
    ).rejects.toMatchObject({ output: { statusCode: 403 } })
    expect(fetchMock.mock.calls[0][1].headers.accept).toBe('text/csv')
  })
})
