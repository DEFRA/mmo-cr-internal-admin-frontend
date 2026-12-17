import { beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'

const mocks = vi.hoisted(() => ({
  createLogoutUrl: vi.fn(),
  logger: { info: vi.fn(), error: vi.fn() }
}))

vi.mock('#/server/common/helpers/logging/logger.js', () => ({
  createLogger: () => mocks.logger
}))

vi.mock('#/server/common/helpers/admin-auth/entra.js', () => ({
  createLogoutUrl: mocks.createLogoutUrl
}))

const { signOut } = await import('./index.js')

function createRouteHandler(path = '/sign-out') {
  const routes = []
  signOut.plugin.register({
    route: (registeredRoutes) => routes.push(...registeredRoutes)
  })
  return routes.find((route) => route.path === path).handler
}

function createResponseHarness() {
  return {
    redirect: vi.fn((location) => ({
      location,
      statusCode: 302,
      code(statusCode) {
        this.statusCode = statusCode
        return this
      }
    }))
  }
}

describe('sign out', () => {
  beforeEach(() => {
    config.set('authentication.mode', 'workforce')
    mocks.createLogoutUrl.mockReset()
  })

  test('clears the local session before redirecting to Entra sign-out', async () => {
    let sessionExists = true
    const request = {
      yar: {
        reset: vi.fn(() => {
          sessionExists = false
        })
      }
    }
    mocks.createLogoutUrl.mockImplementation(async () => {
      expect(sessionExists).toBe(false)
      return new URL('https://login.microsoftonline.com/logout')
    })
    const h = createResponseHarness()

    const response = await createRouteHandler()(request, h)

    expect(request.yar.reset).toHaveBeenCalledOnce()
    expect(response.location).toBe('https://login.microsoftonline.com/logout')
    expect(response.statusCode).toBe(303)
  })

  test('falls back to the local signed-out page if Entra sign-out cannot start', async () => {
    mocks.createLogoutUrl.mockRejectedValue(new Error('provider unavailable'))
    const request = {
      yar: { reset: vi.fn() },
      logger: { error: vi.fn() }
    }
    const h = createResponseHarness()

    const response = await createRouteHandler()(request, h)

    expect(response.location).toBe('/signed-out')
    expect(response.statusCode).toBe(303)
    expect(request.logger.error).toHaveBeenCalledWith(
      '[AUTH][SIGN-OUT][signOut][LOGOUT-URL-FAILURE][{"errorType":"Error"}]'
    )
    expect(JSON.stringify(request.logger.error.mock.calls)).not.toContain(
      'provider unavailable'
    )
  })

  test('shows the signed-out page and a 403 access-denied page', () => {
    const response = { code: vi.fn(() => response) }
    const h = { view: vi.fn(() => response) }

    createRouteHandler('/signed-out')({}, h)
    createRouteHandler('/access-denied')({}, h)

    expect(h.view).toHaveBeenNthCalledWith(1, 'sign-out/index', {
      pageTitle: 'You have signed out'
    })
    expect(h.view).toHaveBeenNthCalledWith(
      2,
      'error/index',
      expect.objectContaining({ heading: 'Access denied' })
    )
    expect(response.code).toHaveBeenCalledWith(403)
  })
})
