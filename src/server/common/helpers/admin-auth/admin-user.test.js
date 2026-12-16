import { describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'
import {
  getAdminUser,
  hasValidAdminSession,
  roleForClaim,
  setAdminRole,
  signIn
} from './admin-user.js'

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

  test('refuses to create a session without a recognised role', () => {
    expect(() =>
      signIn(createRequest(), { userId: 'x', roleKeys: ['not-a-role'] })
    ).toThrow('Cannot create an admin session without a recognised role')
  })

  test('rejects sessions whose stored role is no longer recognised', () => {
    const request = createRequest()
    signIn(request, { userId: 'x', roleKey: 'helpline' })
    request.yar.set('adminUser', { userId: 'x', roleKeys: ['retired-role'] })

    expect(hasValidAdminSession(request)).toBe(false)
  })

  test('treats an unavailable session as signed out', () => {
    const request = {
      yar: {
        get: () => {
          throw new Error('session not loaded')
        }
      }
    }

    expect(getAdminUser(request)).toBeNull()
    expect(hasValidAdminSession(request)).toBe(false)
  })

  test('switches the previewed role of a signed-in user', () => {
    const request = createRequest()
    signIn(request, { userId: 'x', roleKey: 'helpline' })

    setAdminRole(request, 'Full Ops')

    expect(getAdminUser(request)).toMatchObject({
      role: 'Full Ops',
      roleKeys: ['full-ops']
    })
    expect(hasValidAdminSession(request)).toBe(true)
  })

  test('ignores role claims that are not strings', () => {
    expect(roleForClaim(42)).toBeNull()
  })
})
