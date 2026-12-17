import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'

vi.mock(
  '#/server/common/helpers/backend/access-tokens.js',
  async (original) => ({
    ...(await original()),
    getAccessToken: vi.fn(async () => 'staff-token')
  })
)

const { vesselTrips } = await import('./vessel-trips.js')

const VESSEL_ID = '00000000-0000-4000-8000-000000000011'

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

describe('Vessel fishing trips', () => {
  let fetchMock

  beforeEach(() => {
    config.set('authentication.mode', 'workforce')
    config.set('backendServices.catchRecording.url', 'https://backend.test/crs')
    config.set('backendServices.catchRecording.scope', 'api://crs/.default')
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    config.set('authentication.mode', 'mock')
    config.set('backendServices.catchRecording.url', null)
    config.set('backendServices.catchRecording.scope', null)
  })

  test('searches the admin catch records for the vessel and maps them to trips', async () => {
    fetchMock.mockResolvedValue(
      json({
        page: 2,
        pageSize: 10,
        totalItems: 12,
        totalPages: 2,
        items: [
          {
            reference: 'GBR-PH1234-171226-114857',
            tripEndDate: '2026-12-17',
            createdBy: { displayName: 'John Smith' },
            displayStatus: 'received'
          }
        ]
      })
    )

    const result = await vesselTrips(
      {},
      { id: VESSEL_ID },
      {
        from: '2026-12-01',
        to: null,
        user: ' John ',
        status: ['submitted', 'late']
      },
      2
    )

    const url = new URL(fetchMock.mock.calls[0][0])
    expect(url.pathname).toBe('/crs/v1/admin/catch-records')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      vesselId: VESSEL_ID,
      tripEndFrom: '2026-12-01',
      createdBy: 'John',
      page: '2',
      pageSize: '10'
    })
    expect(url.searchParams.has('tripEndTo')).toBe(false)
    expect(url.searchParams.getAll('status')).toEqual(['received', 'late'])
    expect(result).toEqual({
      page: 2,
      totalPages: 2,
      unavailable: false,
      items: [
        {
          tripId: 'GBR-PH1234-171226-114857',
          endDate: '2026-12-17',
          user: 'John Smith',
          status: 'submitted'
        }
      ]
    })
  })

  test('reports the trips as unavailable when the search fails', async () => {
    fetchMock.mockResolvedValue(json({ code: 'FORBIDDEN' }, 403))

    const result = await vesselTrips({}, { id: VESSEL_ID }, { status: [] })

    expect(result).toEqual({
      items: [],
      page: 1,
      totalPages: 1,
      unavailable: true
    })
  })

  test('shows the last page when the requested page is past the end, tolerating missing fields', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ totalPages: 2, items: [] }))
      .mockResolvedValueOnce(
        json({
          totalPages: 2,
          items: [
            {
              reference: 'GBR-PH1234-011226-090000',
              tripEndDate: null,
              createdBy: null,
              displayStatus: 'amended'
            }
          ]
        })
      )

    const result = await vesselTrips({}, { id: VESSEL_ID }, {}, 9)

    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('page')).toBe(
      '2'
    )
    expect(result).toEqual({
      page: 2,
      totalPages: 2,
      unavailable: false,
      items: [
        {
          tripId: 'GBR-PH1234-011226-090000',
          endDate: '',
          user: '',
          status: 'amended'
        }
      ]
    })
  })

  test('treats a response without pages or items as one empty page', async () => {
    fetchMock.mockResolvedValue(json({}))

    expect(await vesselTrips({}, { id: VESSEL_ID }, {})).toEqual({
      items: [],
      page: 1,
      totalPages: 1,
      unavailable: false
    })
  })

  test('still asks the user to sign in again when their tokens are unavailable', async () => {
    const { getAccessToken, sessionExpiredError } =
      await import('#/server/common/helpers/backend/access-tokens.js')
    getAccessToken.mockRejectedValueOnce(sessionExpiredError())

    await expect(vesselTrips({}, { id: VESSEL_ID }, {})).rejects.toMatchObject({
      data: { reauthenticate: true }
    })
  })

  test('uses the mock trips for mock vessels', async () => {
    const result = await vesselTrips(
      {},
      {
        id: 'lady-jane',
        trips: [
          { tripId: 'A1', endDate: '2026-06-16', user: 'Jo', status: 'late' }
        ]
      },
      { status: ['late'] }
    )

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.items.map((trip) => trip.tripId)).toEqual(['A1'])
  })
})
