import { describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'
import { getAdminUser, hasValidAdminSession, signIn } from './admin-user.js'

function createRequest() {
  const session = new Map()
  return {
    yar: {
      get: (key) => session.get(key),
      set: (key, value) => session.set(key, value),
      reset: vi.fn(() => session.clear())
    }
  }
}

describe('admin user session', () => {
  test('rotates the session and stores recognized assigned roles', () => {
    const request = createRequest()

    signIn(request, {
      userId: 'entra-object-id',
      name: 'Admin User',
      email: 'admin@example.test',
      roleKeys: ['helpline', 'compliance']
    })

    expect(request.yar.reset).toHaveBeenCalledOnce()
    expect(getAdminUser(request)).toMatchObject({
      userId: 'entra-object-id',
      role: 'Helpline Team, Compliance / Investigations',
      roleKeys: ['helpline', 'compliance']
    })
    expect(hasValidAdminSession(request)).toBe(true)
  })

  test('rejects sessions after the configured cache TTL', () => {
    const request = createRequest()
    signIn(request, {
      userId: 'entra-object-id',
      name: 'Admin User',
      email: 'admin@example.test',
      roleKey: 'helpline'
    })

    expect(
      hasValidAdminSession(
        request,
        Date.now() + config.get('session.cache.ttl') + 1
      )
    ).toBe(false)
  })
})
