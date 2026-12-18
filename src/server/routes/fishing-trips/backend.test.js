import { load } from 'cheerio'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest'

import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { createAgent } from '#/test-helpers/admin-agent.js'

vi.mock(
  '#/server/common/helpers/backend/access-tokens.js',
  async (original) => ({
    ...(await original()),
    getAccessToken: vi.fn(async () => 'staff-token')
  })
)

const { createServer } = await import('#/server/server.js')

const REFERENCE = 'GBR-PH1234-171226-114857'
const RECORDS = '/crs/v1/admin/catch-records'

const summary = {
  id: 'record-id',
  reference: REFERENCE,
  tripStartDate: '2026-12-16',
  tripEndDate: '2026-12-17',
  vessel: {
    id: '00000000-0000-4000-8000-000000000011',
    name: 'Achilles',
    pln: 'PH1234',
    adminPort: { code: 'GBPLY', name: 'Plymouth' }
  },
  createdBy: { displayName: 'John Smith', vesselRole: 'Skipper (Master)' },
  retainedCatch: true,
  displayStatus: 'amended',
  lateSubmission: false,
  channel: 'app',
  createdAt: '2026-12-17T11:48:57Z',
  receivedAt: '2026-12-17T11:49:10Z',
  submissionCount: 2
}

const detail = (submission) => ({
  ...summary,
  selectedSubmission:
    submission === '1'
      ? { number: 1, isCurrent: false, isOriginal: true }
      : { number: 2, isCurrent: true, isOriginal: false },
  amended: true,
  amendment: submission === '1' ? null : { reason: 'Corrected the cod weight' },
  departurePort: { nameSnapshot: 'Plymouth' },
  returnPort: { nameSnapshot: 'Newlyn' },
  gears: [
    {
      gear: { name: 'Bottom otter trawl' },
      measurements: [{ label: 'Mesh size', value: 80, unit: 'mm' }],
      statisticalRectangle: '30E4',
      catches: [
        {
          species: { name: 'Cod', faoCode: 'COD' },
          weightKg: submission === '1' ? 12 : 14
        }
      ]
    }
  ]
})

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

const csv = (body, filename) =>
  new Response(body, {
    headers: {
      'content-type': 'text/csv',
      'content-disposition': `attachment; filename="${filename}"`
    }
  })

const page = (items) => ({
  page: 1,
  pageSize: 10,
  totalItems: items.length,
  totalPages: 1,
  items
})

// Stub of the Catch Recording Service admin API, routed by method and path
function backend(url, init = {}) {
  const { pathname, searchParams } = new URL(url)
  const method = init.method ?? 'GET'
  const routes = {
    [`GET ${RECORDS}`]: () =>
      ({
        ab: () => json({ statusCode: 400, code: 'SEARCH_TERM_TOO_SHORT' }, 400),
        long: () => json({ statusCode: 400, code: 'VALIDATION_ERROR' }, 400)
      })[searchParams.get('s')]?.() ?? json(page([summary])),
    [`GET ${RECORDS}/export`]: () =>
      searchParams.getAll('status').includes('late')
        ? json({ code: 'EXPORT_TOO_LARGE', details: [{ limit: 50000 }] }, 422)
        : csv('Trip ID\r\nGBR-PH1234-171226-114857\r\n', 'catch-records.csv'),
    [`GET ${RECORDS}/${REFERENCE}`]: () =>
      json(detail(searchParams.get('submission'))),
    [`GET ${RECORDS}/${REFERENCE}/submissions`]: () =>
      json({
        items: [
          {
            number: 2,
            label: 'Amendment 1',
            isCurrent: true,
            isOriginal: false,
            submittedAt: '2026-12-17T13:00:00Z',
            submittedBy: { kind: 'staff', displayName: 'Lucy Harper' },
            amendmentReason: 'Corrected the cod weight',
            artifacts: { pdf: true, json: true }
          },
          {
            number: 1,
            label: 'Original record',
            isCurrent: false,
            isOriginal: true,
            submittedAt: '2026-12-17T11:49:10Z',
            submittedBy: { kind: 'user', displayName: 'John Smith' },
            artifacts: { pdf: false, json: true }
          }
        ]
      }),
    [`GET ${RECORDS}/${REFERENCE}/history`]: () =>
      json(
        page([
          {
            occurredAt: '2026-12-17T13:00:00Z',
            action: { code: 'TRIP_AMENDED', text: 'Amendment 1 submitted' },
            actor: { kind: 'staff', displayName: 'Lucy Harper' }
          }
        ])
      ),
    [`GET ${RECORDS}/${REFERENCE}/notes`]: () =>
      json(
        page([
          {
            sequence: 2,
            text: 'Checked the landing weight.',
            createdAt: '2026-12-17T12:40:00Z',
            author: { displayName: 'Sam Smith', role: 'Service Manager' }
          },
          {
            sequence: 1,
            text: 'Called the skipper.',
            createdAt: '2026-12-17T12:30:00Z',
            author: { displayName: 'Lucy Harper', role: 'Helpline Team' }
          }
        ])
      ),
    [`POST ${RECORDS}/${REFERENCE}/notes`]: () =>
      JSON.parse(init.body).text.includes('REJECT')
        ? json({ statusCode: 422, code: 'INVALID_NOTE' }, 422)
        : json({ id: 'note-3' }, 201),
    [`GET ${RECORDS}/${REFERENCE}/submissions/2/pdf`]: () =>
      new Response('%PDF-1.7', {
        headers: { 'content-type': 'application/pdf' }
      }),
    [`GET ${RECORDS}/GBR-EMPTY-1/submissions`]: () => json({ items: [] }),
    'GET /crs/v1/admin/catch-entries': () =>
      searchParams.get('port') === 'broad'
        ? json({ statusCode: 400, code: 'FILTER_TOO_BROAD' }, 400)
        : json(
            page([
              {
                reference: REFERENCE,
                tripEndDate: '2026-12-17',
                vessel: { name: 'Achilles', pln: 'PH1234' },
                departureDate: '2026-12-16',
                departurePort: { name: 'Plymouth' },
                returnPort: { name: 'Newlyn' },
                species: { name: 'Cod', faoCode: 'COD' },
                gear: { name: 'Bottom otter trawl' },
                weightKg: 14,
                retainedWeightKg: 3
              }
            ])
          ),
    'GET /crs/v1/admin/catch-entries/export': () =>
      searchParams.get('species') === 'all'
        ? json({ code: 'EXPORT_TOO_LARGE', details: [{ limit: 50000 }] }, 422)
        : csv('Trip ID\r\n', 'catch-entries.csv')
  }
  const route = routes[`${method} ${pathname}`]
  return route
    ? route()
    : json({ statusCode: 404, code: 'CATCH_RECORD_NOT_FOUND' }, 404)
}

const rows = ($, testId) =>
  $(`[data-testid="${testId}"] tbody tr`)
    .map((_i, el) => $(el).text().replace(/\s+/g, ' ').trim())
    .get()

const cells = ($, testId) =>
  $(`[data-testid="${testId}"] tbody tr`)
    .map((_i, el) =>
      $(el)
        .find('td')
        .map((_j, td) => $(td).text().trim())
        .get()
        .join(' ')
    )
    .get()

const requests = (fetchMock, method = 'GET') =>
  fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? 'GET') === method)
    .map(([url, init]) => ({ url: new URL(url), init }))

describe('#fishing trips with the Catch Recording Service', () => {
  let server
  let agent
  let fetchMock

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  beforeEach(async () => {
    agent = await createAgent(server).signIn()
    config.set('authentication.mode', 'workforce')
    config.set('backendServices.catchRecording.url', 'https://backend.test/crs')
    config.set('backendServices.catchRecording.scope', 'api://crs/.default')
    fetchMock = vi.fn(async (url, init) => backend(url, init))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    config.set('authentication.mode', 'mock')
    config.set('backendServices.catchRecording.url', null)
    config.set('backendServices.catchRecording.scope', null)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should list the submitted catch records with the filters sent to the service', async () => {
    const { result, statusCode } = await agent.get(
      '/fishing-trips?s=achil&status=submitted&submission-method=app&trip-end-date-from-day=1&trip-end-date-from-month=12&trip-end-date-from-year=2026'
    )
    const $ = load(result)
    const [{ url }] = requests(fetchMock)

    expect(statusCode).toBe(statusCodes.ok)
    expect(rows($, 'trips-table')).toEqual([
      `17 December 2026 ${REFERENCE} PH1234 Achilles John Smith Yes Plymouth Amended App 17 December 2026, 11:48`
    ])
    expect($('[data-testid="trips-table"] a').attr('href')).toBe(
      `/fishing-trips/${REFERENCE}`
    )
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      s: 'achil',
      status: 'received',
      channel: 'app',
      tripEndFrom: '2026-12-01',
      page: '1',
      pageSize: '10'
    })
  })

  test('Should explain a search the service refuses', async () => {
    const $ = load((await agent.get('/fishing-trips?s=ab')).result)
    const other = load((await agent.get('/fishing-trips?s=long')).result)

    expect($('.govuk-error-summary').text()).toContain(
      'Enter at least 3 characters to search'
    )
    expect($('[data-testid="trips-empty"]')).toHaveLength(1)
    expect(other('.govuk-error-summary').text()).toContain(
      'Check your search and filters'
    )
  })

  test('Should show the latest submission with its history and notes', async () => {
    const { result, statusCode } = await agent.get(
      `/fishing-trips/${REFERENCE}`
    )
    const $ = load(result)
    const information = $('[data-testid="trip-information"]').text()

    expect(statusCode).toBe(statusCodes.ok)
    expect(information).toContain('Achilles')
    expect(information).toContain('Skipper (Master)')
    expect(information).toContain('Corrected the cod weight')
    expect(cells($, 'catch-table')).toEqual(['Cod COD 14.00'])
    expect($('[data-testid="trip-version-notice"]').text()).toContain(
      'You are viewing Amendment 1 (current).'
    )
    expect(rows($, 'trip-history')).toEqual([
      '17 December 2026, 13:00 Amendment 1 submitted Lucy Harper'
    ])
    expect($('.app-notes__item').text()).toContain('Called the skipper.')
  })

  test('Should show the original submission', async () => {
    const $ = load(
      (await agent.get(`/fishing-trips/${REFERENCE}?version=original`)).result
    )
    const { url } = requests(fetchMock).find((call) =>
      call.url.pathname.endsWith(REFERENCE)
    )

    expect(url.searchParams.get('submission')).toBe('1')
    expect(cells($, 'catch-table')).toEqual(['Cod COD 12.00'])
    expect($('[data-testid="trip-version-notice"]').text()).toContain(
      'Original record submitted by John Smith'
    )
  })

  test('Should still show the trip when its history and notes cannot be read', async () => {
    fetchMock.mockImplementation(async (url, init) =>
      /\/(history|notes)$/.test(new URL(url).pathname)
        ? json({ code: 'FORBIDDEN' }, 403)
        : backend(url, init)
    )
    const $ = load((await agent.get(`/fishing-trips/${REFERENCE}`)).result)

    expect(rows($, 'trip-history')).toEqual([
      'The history for this trip cannot be shown right now.'
    ])
    expect($('[data-testid="trip-notes-unavailable"]')).toHaveLength(1)
  })

  test('Should return not found for an unknown reference', async () => {
    const { statusCode } = await agent.get('/fishing-trips/GBR-UNKNOWN-1')

    expect(statusCode).toBe(statusCodes.notFound)
  })

  test('Should list every submission with a PDF link only where one is stored', async () => {
    const $ = load(
      (await agent.get(`/fishing-trips/${REFERENCE}/versions`)).result
    )

    expect(rows($, 'trip-versions')).toEqual([
      'Amendment 1 (current) 17 December 2026, 13:00 Lucy Harper Corrected the cod weight Download PDF for Amendment 1 (current)',
      'Original record 17 December 2026, 11:49 John Smith Not applicable'
    ])
    expect($('[data-testid="trip-versions"] a').eq(1).attr('href')).toBe(
      `/fishing-trips/${REFERENCE}/pdf?version=amendment-1`
    )
  })

  test('Should add a correction to the signed-in user’s own note', async () => {
    const response = await agent.post(`/fishing-trips/${REFERENCE}/notes`, {
      note: 'Weight confirmed.',
      correctionOf: '2'
    })
    const [{ init }] = requests(fetchMock, 'POST')

    expect(response.headers.location).toBe(`/fishing-trips/${REFERENCE}#notes`)
    expect(JSON.parse(init.body)).toEqual({
      text: 'Correction to note 2: Weight confirmed.'
    })
    expect(init.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
  })

  test.each([
    [
      'a correction to another author’s note',
      { note: 'Not mine.', correctionOf: '1' },
      'You can only correct your own notes'
    ],
    [
      'a correction that is too long with its prefix',
      { note: 'x'.repeat(1990), correctionOf: '2' },
      'Enter a note of 2,000 characters or fewer'
    ],
    [
      'a note the service refuses',
      { note: 'REJECT' },
      'The note could not be saved'
    ]
  ])('Should explain %s on the notes tab', async (_case, payload, message) => {
    await agent.post(`/fishing-trips/${REFERENCE}/notes`, payload)
    const $ = load((await agent.get(`/fishing-trips/${REFERENCE}`)).result)

    expect($('.govuk-error-summary').text()).toContain(message)
    expect(
      requests(fetchMock, 'POST').filter(({ init }) =>
        JSON.parse(init.body).text.startsWith('Correction')
      )
    ).toEqual([])
  })

  test('Should number the notes by their stored sequence', async () => {
    const $ = load((await agent.get(`/fishing-trips/${REFERENCE}`)).result)

    expect(
      $('.app-notes__item')
        .map((_i, el) => $(el).attr('id'))
        .get()
    ).toEqual(['note-2', 'note-1'])
  })

  test('Should download the stored PDF of the latest submission', async () => {
    const response = await agent.get(`/fishing-trips/${REFERENCE}/pdf`)

    expect(response.statusCode).toBe(statusCodes.ok)
    expect(response.headers['content-type']).toBe('application/pdf')
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="${REFERENCE}-submission-2.pdf"`
    )
    expect(response.payload).toBe('%PDF-1.7')
  })

  test('Should stream the fishing trips export, or return to the list when it is too large', async () => {
    const exported = await agent.get('/fishing-trips/export?status=submitted')
    const refused = await agent.get('/fishing-trips/export?status=late')
    const $ = load((await agent.get(refused.headers.location)).result)

    expect(exported.headers['content-disposition']).toBe(
      'attachment; filename="catch-records.csv"'
    )
    expect(exported.payload).toContain(REFERENCE)
    expect(refused.headers.location).toBe('/fishing-trips?status=late')
    expect($('.govuk-error-summary').text()).toContain(
      'There are too many results to export'
    )
  })

  test('Should show the trip breakdown from the catch entries and export it', async () => {
    const $ = load(
      (
        await agent.get(
          '/trip-breakdown?species=cod&weight-min=10&weight-max=1e999'
        )
      ).result
    )
    const exported = await agent.get('/trip-breakdown/export?species=cod')
    const [{ url }] = requests(fetchMock)

    expect(rows($, 'breakdown-table')).toEqual([
      `17 December 2026 ${REFERENCE} PH1234 Achilles 16 December 2026 Plymouth Newlyn Cod COD Bottom otter trawl 14.00 3.00`
    ])
    expect($('[data-testid="breakdown-table"] a').attr('href')).toBe(
      `/fishing-trips/${REFERENCE}`
    )
    expect(url.searchParams.get('species')).toBe('cod')
    expect(url.searchParams.get('weightMin')).toBe('10')
    expect(url.searchParams.has('weightMax')).toBe(false)
    expect(exported.headers['content-disposition']).toBe(
      'attachment; filename="catch-entries.csv"'
    )
  })

  test('Should show the last page when the requested page is past the end', async () => {
    await agent.get('/fishing-trips?page=5')
    const pages = requests(fetchMock).map(({ url }) =>
      url.searchParams.get('page')
    )

    expect(pages).toEqual(['5', '1'])
  })

  test('Should show the error page when the service is unavailable', async () => {
    fetchMock.mockResolvedValue(json({ code: 'UNAVAILABLE' }, 503))

    const { statusCode } = await agent.get('/fishing-trips')

    expect(statusCode).toBe(statusCodes.serviceUnavailable)
  })

  test('Should not send an empty note', async () => {
    const response = await agent.post(`/fishing-trips/${REFERENCE}/notes`, {
      note: '  '
    })

    expect(response.headers.location).toBe(`/fishing-trips/${REFERENCE}#notes`)
    expect(requests(fetchMock, 'POST')).toEqual([])
  })

  test('Should download the PDF of a named version, or not found when it is not stored', async () => {
    const original = await agent.get(
      `/fishing-trips/${REFERENCE}/pdf?version=original`
    )
    const unknown = await agent.get('/fishing-trips/GBR-UNKNOWN-1/pdf')
    const paths = requests(fetchMock).map(({ url }) => url.pathname)

    expect(original.statusCode).toBe(statusCodes.notFound)
    expect(paths[0]).toBe(`${RECORDS}/${REFERENCE}/submissions/1/pdf`)
    expect(unknown.statusCode).toBe(statusCodes.notFound)
  })

  test('Should show the PDF placeholder while fishing trips use mock data', async () => {
    config.set('backendServices.catchRecording.url', null)
    const { result, statusCode } = await agent.get(
      '/fishing-trips/A45352202606151201/pdf'
    )

    expect(statusCode).toBe(statusCodes.ok)
    expect(load(result)('h1').text()).toBe('Download PDF')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('Should return not found for a record with no submissions', async () => {
    const { statusCode } = await agent.get(
      '/fishing-trips/GBR-EMPTY-1/versions'
    )

    expect(statusCode).toBe(statusCodes.notFound)
  })

  test('Should explain a trip breakdown search or export the service refuses', async () => {
    const $ = load((await agent.get('/trip-breakdown?port=broad')).result)
    const refused = await agent.get('/trip-breakdown/export?species=all')
    const after = load((await agent.get(refused.headers.location)).result)

    expect($('.govuk-error-summary').text()).toContain(
      'Your filters match too many results'
    )
    expect(refused.headers.location).toBe('/trip-breakdown?species=all')
    expect(after('.govuk-error-summary').text()).toContain(
      'There are too many results to export'
    )
  })
})
