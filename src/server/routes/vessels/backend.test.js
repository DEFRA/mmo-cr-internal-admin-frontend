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

const VESSEL_ID = '00000000-0000-4000-8000-000000000011'
const achilles = {
  id: VESSEL_ID,
  name: 'Achilles',
  identifiers: { registrationNumber: 'A12345' },
  administration: 'England',
  adminPort: { code: 'GBPLY', name: 'Plymouth' },
  typeCode: 'FV',
  status: 'active',
  pln: 'PH1234',
  cfr: 'GBR000A1234'
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

// Stub of the Reference Data Service, routed by path
function backend(url) {
  const { pathname, searchParams } = new URL(url)
  if (pathname.endsWith(`/vessels/${VESSEL_ID}`)) {
    return json(achilles)
  }
  if (pathname.endsWith('/vessels') && searchParams.get('format') === 'csv') {
    return new Response('Vessel,PLN\r\nAchilles,PH1234\r\n', {
      headers: {
        'content-type': 'text/csv',
        'content-disposition': 'attachment; filename="vessels-2026-12-17.csv"'
      }
    })
  }
  if (pathname.endsWith('/vessels')) {
    return json({ total: 1, offset: 0, limit: 10, items: [achilles] })
  }
  return json({ error: { code: 'route_not_found' } }, 404)
}

const rows = ($, testId) =>
  $(`[data-testid="${testId}"] tbody tr`)
    .map((_i, el) => $(el).text().replace(/\s+/g, ' ').trim())
    .get()

describe('#vessels with the Reference Data Service', () => {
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
    config.set('backendServices.referenceData.url', 'https://backend.test/rds')
    config.set('backendServices.referenceData.scope', 'api://rds/.default')
    fetchMock = vi.fn(async (url) => backend(url))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    config.set('authentication.mode', 'mock')
    config.set('backendServices.referenceData.url', null)
    config.set('backendServices.referenceData.scope', null)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should list the Reference Data Service vessels', async () => {
    const { result, statusCode } = await agent.get('/vessels?s=achil')
    const $ = load(result)

    expect(statusCode).toBe(statusCodes.ok)
    expect(rows($, 'vessels-table')).toEqual([
      'Achilles PH1234 A12345 England Plymouth GBPLY GBR000A1234 Active'
    ])
    expect($('[data-testid="vessels-table"] a').attr('href')).toBe(
      `/vessels/${VESSEL_ID}`
    )
  })

  test('Should show the Reference Data Service vessel details', async () => {
    const { result, statusCode } = await agent.get(`/vessels/${VESSEL_ID}`)
    const $ = load(result)

    expect(statusCode).toBe(statusCodes.ok)
    expect($('h1').text()).toContain('Achilles')
    expect($('.govuk-summary-list__value').first().text().trim()).toBe(
      'Achilles'
    )
    expect(rows($, 'vessel-trips')).toEqual([
      'No fishing trips recorded for Achilles.'
    ])
    expect(rows($, 'vessel-users')).toEqual([
      'No users are linked to this vessel.'
    ])
  })

  test('Should keep notes for a Reference Data Service vessel in the session', async () => {
    await agent.post(`/vessels/${VESSEL_ID}/notes`, {
      note: 'Called the owner.'
    })
    const $ = load((await agent.get(`/vessels/${VESSEL_ID}`)).result)

    expect($('.app-notes__item').first().text()).toContain('Called the owner.')
    expect(rows($, 'vessel-history')[0]).toContain('Note added')
  })

  test('Should stream the service CSV export', async () => {
    const response = await agent.get('/vessels/export?status=active')

    expect(response.statusCode).toBe(statusCodes.ok)
    expect(response.headers['content-type']).toContain('text/csv')
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="vessels-2026-12-17.csv"'
    )
    expect(response.payload).toBe('Vessel,PLN\r\nAchilles,PH1234\r\n')
  })

  test('Should return not found for an unknown vessel GUID', async () => {
    const { statusCode } = await agent.get(
      '/vessels/00000000-0000-4000-8000-00000000ffff'
    )

    expect(statusCode).toBe(statusCodes.notFound)
  })
})
