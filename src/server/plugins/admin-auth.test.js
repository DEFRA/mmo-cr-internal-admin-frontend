import { describe, expect, test, vi } from 'vitest'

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
    logger: { warn: vi.fn() },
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
  })
})
