import { load } from 'cheerio'

import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { createAgent } from '#/test-helpers/admin-agent.js'

const AMENDED = '/fishing-trips/A45352202606151201'

const clean = (text) => text.replace(/\s+/g, ' ').trim()
const rows = ($, testId) =>
  $(`[data-testid="${testId}"] tbody tr`)
    .map((_i, row) =>
      clean(
        $(row)
          .children()
          .map((_j, cell) => $(cell).text())
          .get()
          .join(' ')
      )
    )
    .get()
const notice = ($) => clean($('[data-testid="trip-version-notice"]').text())

describe('#fishingTripProfile', () => {
  let server
  let agent

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  beforeEach(async () => {
    agent = await createAgent(server).signIn()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should show the latest amendment with trip information and catch', async () => {
    const { result, statusCode } = await agent.get(AMENDED)
    const $ = load(result)

    expect(statusCode).toBe(statusCodes.ok)
    expect(clean($('title').text())).toContain('Trip A45352202606151201')
    expect($('h1').text()).toBe('Trip details')
    expect(notice($)).toBe(
      'You are viewing Amendment 3 (current). View amended records'
    )
    expect($('a[href="/vessels/quatro"]').text()).toBe('Quatro')
    expect(rows($, 'catch-table')).toEqual([
      'Spinous spider crab SCR 16.00 3.00'
    ])
    expect(rows($, 'trip-history')[0]).toContain('Amendment 3')
    expect(clean($('[data-testid="trip-actions"]').text())).toBe(
      'View original record View amended records Download PDF'
    )
  })

  test('Should show the original record and older amendments', async () => {
    const original = load(
      (await agent.get(`${AMENDED}?version=original`)).result
    )
    const older = load(
      (await agent.get(`${AMENDED}?version=amendment-1`)).result
    )
    const current = load((await agent.get(`${AMENDED}?version=current`)).result)

    expect(original('h1').text()).toBe('Original submitted record')
    expect(notice(original)).toBe(
      'Original record submitted by Peter Petrelli on 15 June 2026, 12:01.'
    )
    expect(rows(original, 'catch-table')).toEqual([
      'Spinous spider crab SCR 14.00'
    ])
    expect(original('[data-testid="trip-actions"]').text()).not.toContain(
      'View original record'
    )
    expect(notice(older)).toBe(
      'You are viewing Amendment 1. Return to amended records'
    )
    expect(rows(older, 'catch-table')).toEqual([
      'Spinous spider crab SCR 15.00'
    ])
    expect(notice(current)).toBe(
      'You are viewing Amendment 3 (current). Return to trip details'
    )
  })

  test('Should return not found for unknown trips and missing amendments', async () => {
    const statuses = await Promise.all(
      ['/fishing-trips/Z99999', `${AMENDED}?version=amendment-9`].map(
        async (url) => (await agent.get(url)).statusCode
      )
    )

    expect(statuses).toEqual([statusCodes.notFound, statusCodes.notFound])
  })

  test('Should add a numbered note at the top and record it in the history', async () => {
    const { statusCode, headers } = await agent.post(`${AMENDED}/notes`, {
      note: 'Called the skipper.'
    })
    const $ = load((await agent.get(AMENDED)).result)
    const notes = $('.app-notes__item')
      .map((_i, el) => clean($(el).text()))
      .get()

    expect(statusCode).toBe(statusCodes.found)
    expect(headers.location).toBe(`${AMENDED}#notes`)
    expect(notes).toHaveLength(4)
    expect(notes[0]).toContain('Note 4 · Sam Smith')
    expect(notes[0]).toContain('Called the skipper.')
    expect(rows($, 'trip-history')[0]).toContain('Note added')
  })

  test('Should list every version with download links', async () => {
    const $ = load((await agent.get(`${AMENDED}/versions`)).result)
    const versions = rows($, 'trip-versions')

    expect(clean($('h1').text())).toContain('Version history')
    expect(versions).toHaveLength(4)
    expect(versions.join('|')).toContain('Original')
    expect(versions.join('|')).toContain('Amendment 3')
  })

  test('Should record the vessel being removed from the trip creator in History', async () => {
    await agent.post('/users/1237/vessels/remove', { vessel: 'sea-otter' })
    const $ = load(
      (await agent.get('/fishing-trips/C34245202608171402')).result
    )

    expect(
      $('[data-testid="trip-history"] tbody tr:first-child td:nth-child(2)')
        .text()
        .trim()
    ).toBe('Vessel removed')
  })

  test('Should show whether the trip was amended and why', async () => {
    const amended = load((await agent.get(AMENDED)).result)
    const submitted = load(
      (await agent.get('/fishing-trips/C34245202608171402')).result
    )
    const summary = ($) => {
      const keys = $(
        '[data-testid="trip-information"] .govuk-summary-list__row'
      )
        .map((_i, row) => clean($(row).text()))
        .get()
      const amendedAt = keys.findIndex((row) => row.startsWith('Amended '))
      return keys.slice(amendedAt - 1, amendedAt + 2)
    }

    expect(summary(amended)[0]).toContain('Submission method')
    expect(summary(amended)[1]).toBe('Amended Yes')
    expect(summary(amended)[2]).toMatch(/^Amendment reason (?!N\/A)/)
    expect(summary(submitted).slice(1)).toEqual([
      'Amended No',
      'Amendment reason N/A'
    ])
    expect(rows(submitted, 'catch-table').slice(0, 3)).toEqual([
      'Edible crab CRE 18.00 14.00 1.00 4.00',
      'Whelk WHE 26.00 22.00 1.00 4.00',
      'Common sole SOL 8.00 6.00 1.00 2.00'
    ])
  })

  test('Should show vessel and user details in their own tabs in the original layout', async () => {
    const $ = load(
      (await agent.get('/fishing-trips/J12345202608301410?layout=original'))
        .result
    )
    const text = (selector) =>
      $(selector)
        .map((_i, el) => $(el).text().trim())
        .get()

    expect(
      text('[data-testid="trip-information"] .govuk-summary-list__key')
    ).toEqual([
      'Status',
      'PLN',
      'Trip start date',
      'Trip end date',
      'Retained catch',
      'Admin port',
      'Port code',
      'Created on',
      'Received on',
      'Late submission',
      'Submission method',
      'Amended',
      'Amendment reason'
    ])
    expect($('.govuk-details')).toHaveLength(0)
    expect(text('.govuk-tabs__tab')).toEqual([
      'Catch breakdown',
      'Vessel',
      'User',
      'History',
      'Notes'
    ])
    expect(text('[data-testid="trip-vessel"] tbody td')).toEqual([
      'Northern Star',
      'PZ45',
      'Newlyn',
      'Newlyn'
    ])
    expect(text('[data-testid="trip-user"] tbody td')).toEqual([
      'Alice Wilson',
      'Owner (Nominee)'
    ])
  })
})
