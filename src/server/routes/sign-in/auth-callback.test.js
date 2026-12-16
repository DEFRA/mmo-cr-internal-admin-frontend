import { beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'
import {
  getAdminUser,
  hasValidAdminSession
} from '#/server/common/helpers/admin-auth/admin-user.js'

const mocks = vi.hoisted(() => ({
  completeAuthorization: vi.fn(),
  createAuthorizationUrl: vi.fn()
}))

vi.mock('#/server/common/helpers/admin-auth/entra.js', () => ({
  completeAuthorization: mocks.completeAuthorization,
  createAuthorizationUrl: mocks.createAuthorizationUrl,
  EntraAuthenticationError: class EntraAuthenticationError extends Error {
    constructor(reason) {
      super(reason)
      this.reason = reason
    }
  }
}))

const { authCallbackController, authStartController } =
  await import('./controller.js')

function createRequest() {
  const session = new Map()
  return {
    url: { search: '' },
    yar: {
      get: (key) => session.get(key),
      set: (key, value) => session.set(key, value),
      reset: vi.fn(() => session.clear())
    },
    logger: {
      error: vi.fn(),
      warn: vi.fn()
    }
  }
}

function createResponseHarness() {
  const h = {
    redirect: vi.fn((location) => ({
      location,
      statusCode: 302,
      headers: {},
      code(statusCode) {
        this.statusCode = statusCode
        return this
      },
      header(name, value) {
        this.headers[name] = value
        return this
      }
    }))
  }
  return h
}

describe('Entra authorization callback', () => {
  beforeEach(() => {
    config.set('authentication.mode', 'workforce')
    mocks.completeAuthorization.mockReset()
  })

  test('creates an authenticated session and redirects to the safe return URL', async () => {
    mocks.completeAuthorization.mockResolvedValue({
      account: {
        userId: 'entra-object-id',
        name: 'Admin User',
        email: 'admin@example.test',
        roleKey: 'helpline'
      },
      returnTo: '/users'
    })
    const request = createRequest()
    const h = createResponseHarness()

    const response = await authCallbackController.handler(request, h)

    expect(response.location).toBe('/users')
    expect(response.statusCode).toBe(303)
    expect(response.headers['Cache-Control']).toBe('no-store')
    expect(request.yar.reset).toHaveBeenCalledOnce()
    expect(getAdminUser(request)).toMatchObject({
      userId: 'entra-object-id',
      roleKey: 'helpline'
    })
    expect(hasValidAdminSession(request)).toBe(true)
  })

  test('redirects provider failures to sign-in without exposing error details', async () => {
    mocks.completeAuthorization.mockRejectedValue(
      new Error('sensitive protocol response')
    )
    const request = createRequest()
    const h = createResponseHarness()

    const response = await authCallbackController.handler(request, h)

    expect(response.location).toBe('/sign-in?error=1')
    expect(request.logger.error).toHaveBeenCalledWith(
      {
        event: 'entra_callback_failed',
        reason: 'provider_or_protocol_error'
      },
      'Microsoft Entra sign-in could not be completed'
    )
    expect(JSON.stringify(request.logger.error.mock.calls)).not.toContain(
      'sensitive protocol response'
    )
  })

  test('denies authenticated users without a recognized app role', async () => {
    const { EntraAuthenticationError } =
      await import('#/server/common/helpers/admin-auth/entra.js')
    mocks.completeAuthorization.mockRejectedValue(
      new EntraAuthenticationError('missing_or_ambiguous_role')
    )
    const request = createRequest()
    const h = createResponseHarness()

    const response = await authCallbackController.handler(request, h)

    expect(response.location).toBe('/access-denied')
    expect(request.logger.warn).toHaveBeenCalledOnce()
    expect(getAdminUser(request)).toBeNull()
  })

  test('logs role values that match no Admin role', async () => {
    mocks.completeAuthorization.mockResolvedValue({
      account: {
        userId: 'entra-object-id',
        roleKeys: ['helpline'],
        ignoredRoleValues: ['Other.App.Role']
      },
      returnTo: '/'
    })
    const request = createRequest()

    await authCallbackController.handler(request, createResponseHarness())

    expect(request.logger.warn).toHaveBeenCalledWith(
      { event: 'entra_roles_ignored', roleValues: ['Other.App.Role'] },
      expect.any(String)
    )
  })

  test('shows sign-in as unavailable when Microsoft sign-in cannot start', async () => {
    mocks.createAuthorizationUrl.mockRejectedValue(
      new Error('discovery failed')
    )
    const request = createRequest()
    const view = {
      statusCode: 200,
      headers: {},
      code(statusCode) {
        this.statusCode = statusCode
        return this
      },
      header(name, value) {
        this.headers[name] = value
        return this
      }
    }
    const h = { view: vi.fn(() => view) }

    const response = await authStartController.handler(request, h)

    expect(response.statusCode).toBe(503)
    expect(response.headers['Cache-Control']).toBe('no-store')
    expect(h.view).toHaveBeenCalledWith(
      'sign-in/index',
      expect.objectContaining({ failed: true })
    )
    expect(request.logger.error).toHaveBeenCalledWith(
      { event: 'entra_authorization_start_failed' },
      expect.any(String)
    )
  })
})
