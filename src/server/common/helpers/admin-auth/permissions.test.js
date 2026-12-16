import { load } from 'cheerio'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  linkRolesFor,
  permissionsFor
} from '#/server/common/helpers/admin-auth/permissions.js'
import { createAgent } from '#/test-helpers/admin-agent.js'

const navItems = ($) =>
  $('.app-admin-header__nav-item')
    .map((_i, el) => $(el).text().trim())
    .get()

describe('#rolePermissions', () => {
  let server
  let agent

  const asRole = async (key) => {
    await agent.get(`/role-preview/${key}`)
    return agent
  }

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

  test('Should only grant Full Ops catch changes once approved', () => {
    const fullOps = { roleKeys: ['full-ops'] }
    expect(permissionsFor(fullOps).amendCatch).toBe(false)

    config.set('authentication.enableFullOpsCatchMutations', true)
    try {
      expect(permissionsFor(fullOps)).toMatchObject({
        amendCatch: true,
        createCatchRecords: true,
        accessCatchRecording: true
      })
    } finally {
      config.set('authentication.enableFullOpsCatchMutations', false)
    }
  })

  test('Should combine permissions for multiple assigned app roles', () => {
    const fdstAndCompliance = {
      roleKeys: ['fdst', 'compliance']
    }
    const fdstAndLicensing = {
      roleKeys: ['fdst', 'fishing-vessel-licensing']
    }

    expect(permissionsFor(fdstAndCompliance)).toMatchObject({
      hasRole: true,
      exportData: true,
      linkVessels: true,
      skipperOnly: true
    })
    expect(linkRolesFor(fdstAndCompliance)).toEqual(['Skipper (Master)'])
    expect(permissionsFor(fdstAndLicensing).skipperOnly).toBe(false)
    expect(linkRolesFor(fdstAndLicensing)).toContain('Owner (Nominee)')
  })

  test('Should show every section to a Service Manager', async () => {
    const $ = load((await agent.get('/users')).result)

    expect(navItems($)).toEqual([
      'Users',
      'Vessels',
      'Fishing trips',
      'Trip breakdown',
      'Audit log',
      'Banner message'
    ])
  })

  test('Should hide prototype navigation marked TBC and deny direct access', async () => {
    await asRole('fishing-vessel-licensing')
    const $ = load((await agent.get('/users')).result)
    const blocked = await agent.get('/trip-breakdown')
    const auditLog = await agent.get('/audit-log')

    expect(navItems($)).toEqual(['Users', 'Vessels'])
    expect(blocked.statusCode).toBe(statusCodes.found)
    expect(blocked.headers.location).toBe('/access-denied')
    expect(auditLog.headers.location).toBe('/access-denied')
  })

  test('Should let Compliance export vessel data but not create users', async () => {
    await asRole('compliance')
    const users = load((await agent.get('/users')).result)
    const vessels = load((await agent.get('/vessels')).result)
    const create = await agent.get('/users/create')

    expect(users('a:contains("Create a new user")')).toHaveLength(0)
    expect(vessels('a:contains("Export vessel data")')).toHaveLength(1)
    expect(create.headers.location).toBe('/access-denied')
  })

  test('Should allow Helpline to amend catch and deny unapproved Full Ops catch changes', async () => {
    const tripPath = '/fishing-trips/C34245202608171402'

    await asRole('helpline')
    const helpline = load((await agent.get(tripPath)).result)
    await asRole('full-ops')
    const fullOps = load((await agent.get(tripPath)).result)
    await asRole('compliance-with-licensing')
    const complianceWithLicensing = load((await agent.get(tripPath)).result)

    expect(helpline('a:contains("Amend catch recording")')).toHaveLength(1)
    expect(fullOps('a:contains("Amend catch recording")')).toHaveLength(0)
    expect(
      complianceWithLicensing('a:contains("Amend catch recording")')
    ).toHaveLength(0)
    expect(
      complianceWithLicensing('a:contains("Download PDF")').length
    ).toBeGreaterThan(0)
    expect(
      complianceWithLicensing('a:contains("View all history")')
    ).toHaveLength(0)
  })

  test('Should limit FDST to skipper links', async () => {
    await asRole('fdst')
    const add = load((await agent.get('/users/1234/vessels/add')).result)
    const remove = load((await agent.get('/users/1234/vessels/remove')).result)

    expect(
      add('select[name="role"] option')
        .map((_i, el) => add(el).val())
        .get()
    ).toEqual(['Skipper (Master)'])
    expect(remove('select[name="vessel"]')).toHaveLength(0)

    await agent.post('/users/1234/vessels/add', {
      vessel: 'quatro',
      role: 'Owner (Nominee)'
    })
    const profile = load((await agent.get('/users/1234')).result)

    expect(profile('[data-testid="user-vessels"]').text()).toContain(
      'Skipper (Master)'
    )
  })

  test('Should label FDST vessel link buttons as skipper', async () => {
    await asRole('fdst')
    const $ = load((await agent.get('/vessels/lady-jane')).result)

    expect($('a[href="/vessels/lady-jane/users/add"]').text().trim()).toBe(
      'Add skipper'
    )
    expect($('a[href="/vessels/lady-jane/users/remove"]').text().trim()).toBe(
      'Remove skipper'
    )
  })

  test.each(['compliance', 'other-operations'])(
    'Should stop %s adding notes to users, vessels and trips',
    async (role) => {
      await asRole(role)
      const pages = [
        '/users/1234',
        '/vessels/lady-jane',
        '/fishing-trips/C34245202608171402'
      ]

      for (const path of pages) {
        const $ = load((await agent.get(path)).result)
        expect($('textarea[name="note"]')).toHaveLength(0)
      }

      const { headers } = await agent.post('/vessels/lady-jane/notes', {
        note: 'Blocked note'
      })
      expect(headers.location).toBe('/access-denied')
    }
  )

  test('Should hide user contact details from Other Operations', async () => {
    await asRole('other-operations')
    const $ = load((await agent.get('/users')).result)
    const byEmail = load((await agent.get('/users?s=joe.bloggs@')).result)
    const profile = load((await agent.get('/users/1234')).result)

    expect(
      $('[data-testid="users-table"] thead th')
        .map((_i, el) => $(el).text().trim())
        .get()
    ).toEqual([
      'Name',
      'Administration',
      'Status',
      'Assisted digital',
      'Created on'
    ])
    expect($('main').text()).toContain('Search by name')
    expect($('main').text()).not.toContain('email or telephone')
    expect(profile('dt:contains("Email address")')).toHaveLength(0)
    expect(profile('dt:contains("Phone number")')).toHaveLength(0)
    expect(profile('dt:contains("Postal address")')).toHaveLength(0)
    expect(byEmail('[data-testid="users-empty"]')).toHaveLength(1)
  })
})
