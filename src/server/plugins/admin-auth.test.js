import { describe, expect, test, vi } from 'vitest'

import { signIn } from '#/server/common/helpers/admin-auth/admin-user.js'
import { adminAuth } from './admin-auth.js'

function onPreHandler() {
  let handler
  adminAuth.plugin.register({
    ext: (_event, fn) => {
      handler = fn
    }
  })
  return handler
}

function createRequest(path, session = {}) {
  const store = new Map(Object.entries(session))
  return {
    path,
    url: new URL(`http://admin.test${path}`),
    logger: { info: vi.fn(), warn: vi.fn() },
    yar: {
      get: (key) => store.get(key),
      set: (key, value) => store.set(key, value),
      reset: vi.fn(() => store.clear()),
      store
    }
  }
}

const toolkit = {
  continue: Symbol('continue'),
  redirect: vi.fn((location) => ({
    location,
    takeover: () => ({ location })
  }))
}

describe('#adminAuth', () => {
  test('lets public pages through without a session', () => {
    expect(onPreHandler()(createRequest('/signed-out'), toolkit)).toBe(
      toolkit.continue
    )
  })

  test('remembers the requested page before sending users to sign in', () => {
    const request = createRequest('/vessels?page=2')

    const response = onPreHandler()(request, toolkit)

    expect(response.location).toBe('/sign-in')
    expect(request.yar.store.get('authReturnTo')).toBe('/vessels?page=2')
    expect(request.logger.info).toHaveBeenCalledWith(
      '[AUTH][SESSION][onPreHandler][MISSING-REDIRECT]'
    )
  })

  test('clears an expired session and tells the user it expired', () => {
    const request = createRequest('/users', {
      adminUser: { userId: 'x', roleKeys: ['helpline'] },
      adminUserCreatedAt: Date.now() - 60_000,
      adminUserExpiresAt: Date.now() - 1
    })

    const response = onPreHandler()(request, toolkit)

    expect(response.location).toBe('/sign-in?expired=1')
    expect(request.yar.reset).toHaveBeenCalled()
    expect(request.logger.info).toHaveBeenCalledWith(
      '[AUTH][SESSION][onPreHandler][EXPIRED]'
    )
  })

  test('logs the permission and role keys when access is denied', () => {
    const request = createRequest('/audit-log')
    signIn(request, { userId: 'x', roleKeys: ['helpline'] })

    const response = onPreHandler()(request, toolkit)

    expect(response.location).toBe('/access-denied')
    expect(request.logger.warn).toHaveBeenCalledWith(
      '[AUTH][ACCESS][onPreHandler][DENIED][{"permission":"auditLog","roleKeys":["helpline"]}]'
    )
  })
})
