import { load } from 'cheerio'

import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { createAgent } from '#/test-helpers/admin-agent.js'

describe('#tripLayoutsArchive', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should list the archived layouts, each opening the example trip in a new tab', async () => {
    const agent = await createAgent(server).signIn()
    const { result, statusCode } = await agent.get('/trip-layouts/archive')
    const $ = load(result)
    const links = $('[data-testid="archived-layouts"] a')

    expect(statusCode).toBe(statusCodes.ok)
    expect($('h1').text()).toBe('Archived layouts')
    expect($('.govuk-back-link').attr('href')).toBe('/')
    expect($('[aria-current="page"]').first().text()).toBe('Fishing trips')
    expect(links).toHaveLength(9)
    expect(links.map((_i, el) => $(el).text().split(/[ :]/)[0]).get()).toEqual([
      'A',
      'C',
      'B',
      'B2',
      'E',
      'E2',
      'F',
      'F2',
      'D'
    ])
    expect(links.first().text()).toBe('A (as-is) (opens in new tab)')
    expect(links.map((_i, el) => $(el).attr('href')).get()).toEqual(
      ['as-is', 'c', 'b', 'b2', 'e', 'e2', 'f', 'f2', 'd'].map(
        (key) => `/fishing-trips/C34245202608171402?layout=${key}`
      )
    )
    expect(links.first().attr('target')).toBe('_blank')
    expect((await agent.get(links.last().attr('href'))).statusCode).toBe(
      statusCodes.ok
    )
  })

  test('Should show trip details and status in two columns by default', async () => {
    const agent = await createAgent(server).signIn()
    const $ = load(
      (await agent.get('/fishing-trips/C34245202608171402')).result
    )
    const home = load((await agent.get('/')).result)
    const columns = $(
      '[data-testid="trip-information"] .govuk-grid-column-one-half'
    )
      .map((_i, el) =>
        $(el)
          .find('.govuk-summary-list__key')
          .map((_j, key) => $(key).text().trim())
          .get()
          .join('|')
      )
      .get()

    expect($('h1').text()).toBe('Trip details')
    expect($('h1').hasClass('govuk-visually-hidden')).toBe(true)
    expect(columns).toEqual([
      'Trip ID|Vessel name|PLN|Created by|User role|Departure date|Departure port|Return date|Return port',
      'Status|Created on|Received on|Submission method|Amended|Amendment reason|Retained catch|Admin port|Admin port code'
    ])
    expect($('.app-trip-actions--top').text()).toContain(
      'Amend catch recording'
    )
    expect(
      $('.govuk-tabs__tab')
        .map((_i, el) => $(el).text().trim())
        .get()
    ).toEqual(['Catch breakdown', 'History', 'Notes'])
    expect($('[data-testid="catch-table"]')).toHaveLength(3)
    expect(home('[data-testid="portal-sections"]').text()).toContain(
      'Current layout: Option 2 (two-column information).'
    )
  })

  test('Should no longer offer Option 1 or Option 1.2', async () => {
    const agent = await createAgent(server).signIn()
    const home = load((await agent.get('/')).result)
    const statuses = await Promise.all(
      ['/trip-layouts/option-1', '/trip-layouts/option-1-2'].map(
        async (url) => (await agent.get(url)).statusCode
      )
    )
    const oldLink = await agent.get(
      '/fishing-trips/C34245202608171402?gear-example=pots-trammel&layout=a'
    )

    expect(home('a[href^="/trip-layouts/option-"]')).toHaveLength(0)
    expect(statuses).toEqual([statusCodes.notFound, statusCodes.notFound])
    expect(oldLink.headers.location).toBe('/fishing-trips/C34245202608171402')
  })
})
