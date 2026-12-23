import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'

const mocks = vi.hoisted(() => ({
  refreshAccessToken: vi.fn(),
  requestAppAccessToken: vi.fn()
}))

vi.mock('#/server/common/helpers/admin-auth/entra.js', () => ({
  refreshAccessToken: mocks.refreshAccessToken,
  requestAppAccessToken: mocks.requestAppAccessToken
}))

const {
  clearAppAccessTokens,
  getAccessToken,
  needsReauthentication,
  storeTokenSet
} = await import('./access-tokens.js')

function createRequest() {
  const session = new Map()
  return {
    session,
    yar: {
      get: (key) => session.get(key),
      set: (key, value) => session.set(key, value)
    }
  }
}

const inOneHour = () => Date.now() + 60 * 60 * 1000

describe('Staff access tokens', () => {
  beforeEach(() => {
    mocks.refreshAccessToken.mockReset()
  })

  test('returns the sign-in access token while it is valid', async () => {
    const request = createRequest()
    storeTokenSet(request, {
      scope: 'api://rds/.default',
      accessToken: 'rds-token',
      expiresAt: inOneHour(),
      refreshToken: 'refresh-1'
    })

    expect(await getAccessToken(request, 'api://rds/.default')).toBe(
      'rds-token'
    )
    expect(mocks.refreshAccessToken).not.toHaveBeenCalled()
  })

  test('refreshes expiring or other-scope tokens and keeps the rotated refresh token', async () => {
    const request = createRequest()
    storeTokenSet(request, {
      scope: 'api://rds/.default',
      accessToken: 'rds-token',
      expiresAt: Date.now() + 30 * 1000,
      refreshToken: 'refresh-1'
    })
    mocks.refreshAccessToken.mockResolvedValue({
      accessToken: 'other-token',
      expiresAt: inOneHour(),
      refreshToken: 'refresh-2'
    })

    expect(await getAccessToken(request, 'api://other/.default')).toBe(
      'other-token'
    )
    expect(mocks.refreshAccessToken).toHaveBeenCalledWith(
      'refresh-1',
      'api://other/.default'
    )
    expect(request.session.get('backendTokens')).toMatchObject({
      refreshToken: 'refresh-2',
      accessTokens: {
        'api://rds/.default': { accessToken: 'rds-token' },
        'api://other/.default': { accessToken: 'other-token' }
      }
    })
  })

  test('asks the user to sign in again without tokens or with a revoked refresh token', async () => {
    const withoutTokens = createRequest()
    const revoked = createRequest()
    storeTokenSet(revoked, {
      scope: 'api://rds/.default',
      accessToken: 'rds-token',
      expiresAt: Date.now(),
      refreshToken: 'refresh-1'
    })
    mocks.refreshAccessToken.mockRejectedValue(
      Object.assign(new Error('revoked'), { error: 'invalid_grant' })
    )

    const missingError = await getAccessToken(withoutTokens, 'scope').catch(
      (error) => error
    )
    const revokedError = await getAccessToken(
      revoked,
      'api://rds/.default'
    ).catch((error) => error)

    expect(needsReauthentication(missingError)).toBe(true)
    expect(needsReauthentication(revokedError)).toBe(true)
  })

  test('reports Entra being unreachable as service unavailable', async () => {
    const request = createRequest()
    storeTokenSet(request, {
      scope: 'api://rds/.default',
      accessToken: 'rds-token',
      expiresAt: Date.now(),
      refreshToken: 'refresh-1'
    })
    mocks.refreshAccessToken.mockRejectedValue(new TypeError('fetch failed'))

    await expect(
      getAccessToken(request, 'api://rds/.default')
    ).rejects.toMatchObject({ output: { statusCode: 503 } })
  })
})

describe('Admin app access tokens', () => {
  beforeEach(() => {
    mocks.requestAppAccessToken.mockReset()
    clearAppAccessTokens()
    config.set('backendServices.tokenSource', 'app')
  })

  afterEach(() => {
    config.set('backendServices.tokenSource', 'user')
  })

  test('uses one cached app token per scope for every request, without the session', async () => {
    mocks.requestAppAccessToken.mockResolvedValue({
      accessToken: 'app-token',
      expiresAt: inOneHour()
    })
    const first = createRequest()
    const second = createRequest()

    const tokens = await Promise.all([
      getAccessToken(first, 'api://crs/access_as_user'),
      getAccessToken(second, 'api://crs/access_as_user')
    ])
    const later = await getAccessToken(second, 'api://crs/access_as_user')

    expect([...tokens, later]).toEqual(['app-token', 'app-token', 'app-token'])
    expect(mocks.requestAppAccessToken).toHaveBeenCalledTimes(1)
    expect(mocks.requestAppAccessToken).toHaveBeenCalledWith(
      'api://crs/access_as_user'
    )
    expect(first.session.size).toBe(0)
  })

  test('gets a new app token when the cached one is about to expire', async () => {
    mocks.requestAppAccessToken
      .mockResolvedValueOnce({
        accessToken: 'expiring-token',
        expiresAt: Date.now() + 30 * 1000
      })
      .mockResolvedValueOnce({
        accessToken: 'new-token',
        expiresAt: inOneHour()
      })

    await getAccessToken(createRequest(), 'api://crs/.default')

    expect(await getAccessToken(createRequest(), 'api://crs/.default')).toBe(
      'new-token'
    )
  })

  test('reports a failed app token request as service unavailable and retries next time', async () => {
    mocks.requestAppAccessToken
      .mockRejectedValueOnce(
        Object.assign(new Error('denied'), { error: 'unauthorized_client' })
      )
      .mockResolvedValueOnce({
        accessToken: 'app-token',
        expiresAt: inOneHour()
      })

    const error = await getAccessToken(
      createRequest(),
      'api://crs/.default'
    ).catch((caught) => caught)

    expect(error).toMatchObject({ output: { statusCode: 503 } })
    expect(needsReauthentication(error)).toBe(false)
    expect(await getAccessToken(createRequest(), 'api://crs/.default')).toBe(
      'app-token'
    )
  })
})
