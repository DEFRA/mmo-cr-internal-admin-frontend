import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ refreshAccessToken: vi.fn() }))

vi.mock('#/server/common/helpers/admin-auth/entra.js', () => ({
  refreshAccessToken: mocks.refreshAccessToken
}))

const { getAccessToken, needsReauthentication, storeTokenSet } =
  await import('./access-tokens.js')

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
