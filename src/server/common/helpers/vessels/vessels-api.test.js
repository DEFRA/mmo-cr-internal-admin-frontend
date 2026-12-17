import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'

vi.mock(
  '#/server/common/helpers/backend/access-tokens.js',
  async (original) => ({
    ...(await original()),
    getAccessToken: vi.fn(async () => 'staff-token')
  })
)

const { exportVesselsApi, getVesselApi, searchVesselsApi } =
  await import('./vessels-api.js')

const BASE_URL = 'https://backend.test/reference-data-service'
const VESSEL_ID = '00000000-0000-4000-8000-000000000011'

const apiVessel = {
  id: VESSEL_ID,
  name: 'Achilles',
  identifiers: { cfr: 'GBR000A1234', registrationNumber: 'A12345' },
  administration: 'England',
  adminPort: { code: 'GBPLY', name: 'Plymouth' },
  typeCode: 'FV',
  status: 'decommissioned',
  pln: 'PH1234',
  cfr: 'GBR000A1234',
  displayName: 'Achilles (PH1234)'
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

const requestedUrls = (fetchMock) =>
  fetchMock.mock.calls.map(([url]) => new URL(url))

describe('Reference Data Service vessels', () => {
  let fetchMock

  beforeEach(() => {
    config.set('authentication.mode', 'workforce')
    config.set('backendServices.referenceData.url', `${BASE_URL}/`)
    config.set('backendServices.referenceData.scope', 'api://rds/.default')
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    config.set('authentication.mode', 'mock')
    config.set('backendServices.referenceData.url', null)
    config.set('backendServices.referenceData.scope', null)
  })

  test('searches a page of vessels with the list filters and maps the results', async () => {
    fetchMock.mockResolvedValue(json({ total: 21, items: [apiVessel] }))

    const result = await searchVesselsApi(
      {},
      {
        s: 'achil',
        adminPort: 'ply',
        status: [],
        administration: ['England', 'Wales']
      },
      3,
      10
    )

    const [url] = requestedUrls(fetchMock)
    expect(url.pathname).toBe(
      '/reference-data-service/api/v1/reference-data/vessels'
    )
    expect(url.searchParams.get('query')).toBe('achil')
    expect(url.searchParams.get('adminPort')).toBe('ply')
    expect(url.searchParams.getAll('administration')).toEqual([
      'England',
      'Wales'
    ])
    expect(url.searchParams.get('includeInactive')).toBe('true')
    expect(url.searchParams.get('offset')).toBe('20')
    expect(url.searchParams.get('limit')).toBe('10')
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe(
      'Bearer staff-token'
    )
    expect(result).toEqual({
      page: 3,
      totalPages: 3,
      total: 21,
      items: [
        {
          id: VESSEL_ID,
          name: 'Achilles',
          pln: 'PH1234',
          rss: 'A12345',
          administration: 'England',
          adminPort: 'Plymouth',
          portCode: 'GBPLY',
          cfr: 'GBR000A1234',
          vesselType: 'FV',
          status: 'inactive'
        }
      ]
    })
  })

  test('sends status filters instead of including inactive vessels and clamps the page', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ total: 3, items: [] }))
      .mockResolvedValueOnce(json({ total: 3, items: [apiVessel] }))

    const result = await searchVesselsApi(
      {},
      { status: ['inactive'], administration: [] },
      5,
      10
    )

    const [first, second] = requestedUrls(fetchMock)
    expect(first.searchParams.getAll('status')).toEqual(['inactive'])
    expect(first.searchParams.has('includeInactive')).toBe(false)
    expect(second.searchParams.get('offset')).toBe('0')
    expect(result.page).toBe(1)
  })

  test('uses an exact PLN match for the vessel filter, otherwise the name', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ total: 1, items: [apiVessel] }))
      .mockResolvedValueOnce(json({ total: 1, items: [apiVessel] }))
      .mockResolvedValueOnce(json({ total: 0, items: [] }))
      .mockResolvedValueOnce(json({ total: 1, items: [apiVessel] }))

    await searchVesselsApi({}, { vessel: 'PH1234' }, 1, 10)
    await searchVesselsApi({}, { vessel: 'achil' }, 1, 10)

    const urls = requestedUrls(fetchMock)
    expect(urls[1].searchParams.get('pln')).toBe('PH1234')
    expect(urls[1].searchParams.has('name')).toBe(false)
    expect(urls[2].searchParams.get('pln')).toBe('achil')
    expect(urls[3].searchParams.get('name')).toBe('achil')
    expect(urls[3].searchParams.has('pln')).toBe(false)
  })

  test('streams the CSV export with the same filters', async () => {
    fetchMock.mockResolvedValue(
      new Response('Vessel,PLN\r\nAchilles,PH1234\r\n', {
        headers: {
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="vessels-2026-12-17.csv"'
        }
      })
    )

    const { stream, contentDisposition } = await exportVesselsApi(
      {},
      { s: 'achil', status: ['active'] }
    )
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)

    const [url] = requestedUrls(fetchMock)
    expect(url.searchParams.get('format')).toBe('csv')
    expect(url.searchParams.has('limit')).toBe(false)
    expect(Buffer.concat(chunks).toString()).toBe(
      'Vessel,PLN\r\nAchilles,PH1234\r\n'
    )
    expect(contentDisposition).toBe(
      'attachment; filename="vessels-2026-12-17.csv"'
    )
  })

  test('logs the route template, status and duration but never the vessel id or query', async () => {
    fetchMock.mockImplementation(async (url) =>
      new URL(url).pathname.endsWith('/vessels')
        ? json({ total: 1, items: [apiVessel] })
        : json(apiVessel)
    )
    const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() }

    await getVesselApi({ logger }, VESSEL_ID)
    await searchVesselsApi({ logger }, { s: 'achil', status: [] }, 1, 10)

    const messages = logger.debug.mock.calls.map(([message]) => message)
    expect(messages[0]).toMatch(
      /^\[BACKEND-API\]\[REFERENCE-DATA\]\[getJson\]\[SUCCESS\]\[\{"method":"GET","route":"\/api\/v1\/reference-data\/vessels\/\{id\}","durationMs":\d+,"status":200\}\]$/
    )
    expect(messages.join('\n')).not.toContain(VESSEL_ID)
    expect(messages.join('\n')).not.toContain('achil')
  })

  test('maps a vessel with no optional details to empty fields', async () => {
    fetchMock.mockResolvedValue(
      json({
        id: VESSEL_ID,
        name: 'Unnamed',
        identifiers: { cfr: 'GBR000B0001' },
        administration: null,
        adminPort: null,
        typeCode: null,
        status: 'active',
        pln: null,
        cfr: null
      })
    )

    expect(await getVesselApi({}, VESSEL_ID)).toEqual({
      id: VESSEL_ID,
      name: 'Unnamed',
      pln: '',
      rss: '',
      administration: '',
      adminPort: '',
      portCode: '',
      cfr: 'GBR000B0001',
      vesselType: '',
      status: 'active'
    })
  })

  test('names the CSV download itself when the service sends no filename', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'))
    fetchMock.mockResolvedValue(
      new Response('Vessel\r\n', { headers: { 'content-type': 'text/csv' } })
    )

    try {
      const { contentDisposition } = await exportVesselsApi({}, {})
      expect(contentDisposition).toBe(
        'attachment; filename="vessels-2026-12-17.csv"'
      )
    } finally {
      vi.useRealTimers()
    }
  })

  test('returns no vessel for an unknown or non-GUID id', async () => {
    fetchMock.mockResolvedValue(
      json({ error: { code: 'reference_item_not_found' } }, 404)
    )

    expect(await getVesselApi({}, 'lady-jane')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await getVesselApi({}, VESSEL_ID)).toBeNull()
  })

  test('raises the matching HTTP error when the service refuses the request', async () => {
    fetchMock.mockResolvedValue(json({ error: { code: 'forbidden' } }, 403))

    await expect(getVesselApi({}, VESSEL_ID)).rejects.toMatchObject({
      output: { statusCode: 403 },
      data: { status: 403, code: 'forbidden' }
    })
  })

  test('raises service unavailable when the service cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))

    await expect(
      searchVesselsApi({}, { status: [] }, 1, 10)
    ).rejects.toMatchObject({ output: { statusCode: 503 } })
  })
})
