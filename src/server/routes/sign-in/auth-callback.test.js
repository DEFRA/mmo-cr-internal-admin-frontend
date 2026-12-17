import { beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'
import {
  getAdminUser,
  hasValidAdminSession
} from '#/server/common/helpers/admin-auth/admin-user.js'

const mocks = vi.hoisted(() => ({
  completeAuthorization: vi.fn(),
  createAuthorizationUrl: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

vi.mock('#/server/common/helpers/logging/logger.js', () => ({
  createLogger: () => mocks.logger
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

function createRequest(query = {}) {
  const session = new Map()
  return {
    url: { search: '' },
    query,
    yar: {
      get: (key) => session.get(key),
      set: (key, value) => session.set(key, value),
      reset: vi.fn(() => session.clear())
    }
  }
}

const loggedMessages = (level) => mocks.logger[level].mock.calls.map(([m]) => m)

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
    Object.values(mocks.logger).forEach((fn) => fn.mockReset())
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
    const request = createRequest({ code: 'one-time-code', state: 'state' })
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
    expect(loggedMessages('info')).toEqual([
      '[AUTH][SIGN-IN][logCallbackReceived][CALLBACK-RECEIVED][{"hasCode":true,"hasState":true}]',
      expect.stringMatching(
        /^\[AUTH\]\[SIGN-IN\]\[authCallback\]\[SUCCESS\]\[\{"roleKeys":\["helpline"\],"apiAccess":false,"durationMs":\d+\}\]$/
      )
    ])
    expect(JSON.stringify(mocks.logger.info.mock.calls)).not.toContain(
      'one-time-code'
    )
  })

  test('logs the error Entra returns to the callback', async () => {
    mocks.completeAuthorization.mockRejectedValue(
      Object.assign(new Error('authorization response error'), {
        error: 'invalid_request',
        error_description:
          "AADSTS50011: The redirect URI 'http://localhost' does not match"
      })
    )
    const request = createRequest({
      error: 'invalid_request',
      error_description:
        "AADSTS50011: The redirect URI 'http://localhost' does not match"
    })

    const response = await authCallbackController.handler(
      request,
      createResponseHarness()
    )

    expect(response.location).toBe('/sign-in?error=1')
    expect(loggedMessages('warn')).toEqual([
      '[AUTH][SIGN-IN][logCallbackReceived][CALLBACK-RECEIVED][{"hasCode":false,"hasState":false,"oauthError":"invalid_request","aadstsCode":"AADSTS50011"}]'
    ])
    expect(loggedMessages('error')).toEqual([
      expect.stringMatching(
        /^\[AUTH\]\[SIGN-IN\]\[authCallback\]\[FAILURE\]\[\{"errorType":"Error","reason":"provider_or_protocol_error","oauthError":"invalid_request","aadstsCode":"AADSTS50011","durationMs":\d+\}\]$/
      )
    ])
  })

  test('redirects provider failures to sign-in without exposing error details', async () => {
    mocks.completeAuthorization.mockRejectedValue(
      new Error('sensitive protocol response')
    )
    const request = createRequest()
    const h = createResponseHarness()

    const response = await authCallbackController.handler(request, h)

    expect(response.location).toBe('/sign-in?error=1')
    expect(loggedMessages('error')).toEqual([
      expect.stringContaining(
        '[AUTH][SIGN-IN][authCallback][FAILURE][{"errorType":"Error","reason":"provider_or_protocol_error"'
      )
    ])
    expect(JSON.stringify(mocks.logger.error.mock.calls)).not.toContain(
      'sensitive protocol response'
    )
  })

  test('logs which token claim checks failed', async () => {
    const { EntraAuthenticationError } =
      await import('#/server/common/helpers/admin-auth/entra.js')
    mocks.completeAuthorization.mockRejectedValue(
      Object.assign(
        new EntraAuthenticationError('invalid_identity_token_claims'),
        { failedChecks: ['aud'] }
      )
    )

    await authCallbackController.handler(
      createRequest(),
      createResponseHarness()
    )

    expect(loggedMessages('error')[0]).toContain(
      '"reason":"invalid_identity_token_claims","failedChecks":["aud"]'
    )
  })

  test('denies authenticated users without a recognized app role', async () => {
    const { EntraAuthenticationError } =
      await import('#/server/common/helpers/admin-auth/entra.js')
    mocks.completeAuthorization.mockRejectedValue(
      Object.assign(new EntraAuthenticationError('unrecognised_role'), {
        roleValues: ['Other.App.Role']
      })
    )
    const request = createRequest()
    const h = createResponseHarness()

    const response = await authCallbackController.handler(request, h)

    expect(response.location).toBe('/access-denied')
    expect(loggedMessages('warn')).toEqual([
      expect.stringMatching(
        /^\[AUTH\]\[SIGN-IN\]\[authCallback\]\[ROLES-DENIED\]\[\{"reason":"unrecognised_role","roleCount":1,"durationMs":\d+\}\]$/
      )
    ])
    expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain(
      'Other.App.Role'
    )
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

    expect(loggedMessages('warn')).toContain(
      '[AUTH][SIGN-IN][logIgnoredRoles][ROLES-IGNORED][{"ignoredRoleCount":1}]'
    )
    expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain(
      'Other.App.Role'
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
    expect(loggedMessages('error')).toEqual([
      expect.stringMatching(
        /^\[AUTH\]\[SIGN-IN\]\[authStart\]\[FAILURE\]\[\{"errorType":"Error","durationMs":\d+\}\]$/
      )
    ])
  })
})
