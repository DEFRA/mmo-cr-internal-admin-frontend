import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'

const oidcMocks = vi.hoisted(() => ({
  authorizationCodeGrant: vi.fn(),
  buildAuthorizationUrl: vi.fn(),
  discovery: vi.fn(),
  randomNonce: vi.fn(),
  randomPKCECodeVerifier: vi.fn(),
  randomState: vi.fn(),
  calculatePKCECodeChallenge: vi.fn(),
  buildEndSessionUrl: vi.fn(),
  refreshTokenGrant: vi.fn(),
  clientCredentialsGrant: vi.fn()
}))

vi.mock('openid-client', async (importOriginal) => ({
  ...(await importOriginal()),
  authorizationCodeGrant: oidcMocks.authorizationCodeGrant,
  buildAuthorizationUrl: oidcMocks.buildAuthorizationUrl,
  discovery: oidcMocks.discovery,
  randomNonce: oidcMocks.randomNonce,
  randomPKCECodeVerifier: oidcMocks.randomPKCECodeVerifier,
  randomState: oidcMocks.randomState,
  calculatePKCECodeChallenge: oidcMocks.calculatePKCECodeChallenge,
  buildEndSessionUrl: oidcMocks.buildEndSessionUrl,
  refreshTokenGrant: oidcMocks.refreshTokenGrant,
  clientCredentialsGrant: oidcMocks.clientCredentialsGrant
}))

const undiciMocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  agents: []
}))

vi.mock('undici', () => ({
  fetch: undiciMocks.fetch,
  ProxyAgent: vi.fn(function ProxyAgent({ uri }) {
    this.uri = uri
    this.close = vi.fn()
    undiciMocks.agents.push(this)
  })
}))

import { customFetch } from 'openid-client'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import {
  assertAuthenticationConfiguration,
  completeAuthorization,
  closeEntraClient,
  createAuthorizationUrl,
  createLogoutUrl,
  appTokenScope,
  refreshAccessToken,
  requestAppAccessToken,
  validateIdentityClaims
} from './entra.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const clientId = '22222222-2222-4222-8222-222222222222'
const objectId = '33333333-3333-4333-8333-333333333333'
const redirectUri = 'http://localhost:3000/auth/openid/return'

const validClaims = () => ({
  tid: tenantId,
  iss: `https://login.microsoftonline.com/${tenantId}/v2.0`,
  aud: clientId,
  exp: Math.floor(Date.now() / 1000) + 3600,
  oid: objectId,
  roles: ['helpline'],
  name: 'Admin User',
  preferred_username: 'admin@example.test'
})

describe('Entra authentication', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    config.set('httpProxy', null)
    config.set('isTest', true)
    config.set('backendServices.referenceData.url', null)
    config.set('backendServices.referenceData.scope', null)
    config.set('backendServices.tokenSource', 'user')
  })

  beforeEach(async () => {
    await closeEntraClient()
    Object.values(oidcMocks).forEach((mock) => mock.mockReset())
    config.set('authentication.mode', 'workforce')
    config.set('authentication.entra.tenantId', tenantId)
    config.set('authentication.entra.clientId', clientId)
    config.set('authentication.entra.clientSecret', 'test-client-secret')
    config.set('authentication.entra.redirectUri', redirectUri)
    config.set('authentication.entra.postLogoutRedirectUri', null)
    config.set(
      'session.cookie.password',
      'test-session-password-is-long-enough'
    )
    config.set('isProduction', false)
    oidcMocks.discovery.mockResolvedValue({ issuer: 'workforce-tenant' })
    oidcMocks.randomState.mockReturnValue('state-value')
    oidcMocks.randomNonce.mockReturnValue('nonce-value')
    oidcMocks.randomPKCECodeVerifier.mockReturnValue('verifier-value')
    oidcMocks.calculatePKCECodeChallenge.mockResolvedValue('challenge-value')
    oidcMocks.buildAuthorizationUrl.mockReturnValue(
      new URL('https://login.microsoftonline.com/authorize')
    )
    oidcMocks.authorizationCodeGrant.mockResolvedValue({
      claims: validClaims
    })
  })

  test('asks for a refreshable staff API token when a backend service is configured', async () => {
    config.set('backendServices.referenceData.url', 'https://backend.test')
    config.set('backendServices.referenceData.scope', 'api://rds/.default')
    oidcMocks.authorizationCodeGrant.mockResolvedValue({
      claims: validClaims,
      access_token: 'rds-token',
      refresh_token: 'refresh-token',
      expires_in: 3600
    })
    const session = new Map()
    const request = {
      url: { search: '?code=authorization-code&state=state-value' },
      yar: {
        get: (key) => session.get(key),
        set: (key, value) => session.set(key, value),
        clear: (key) => session.delete(key)
      }
    }

    await createAuthorizationUrl(request)
    const { tokenSet } = await completeAuthorization(request)

    expect(oidcMocks.buildAuthorizationUrl.mock.calls[0][1].scope).toBe(
      'openid profile email offline_access api://rds/.default'
    )
    expect(tokenSet).toMatchObject({
      scope: 'api://rds/.default',
      accessToken: 'rds-token',
      refreshToken: 'refresh-token'
    })
    expect(tokenSet.expiresAt).toBeGreaterThan(Date.now() + 3500 * 1000)
  })

  test('refreshes a staff access token for another API scope', async () => {
    oidcMocks.refreshTokenGrant.mockResolvedValue({
      access_token: 'other-token',
      expires_in: 3600
    })

    const tokenSet = await refreshAccessToken(
      'refresh-token',
      'api://other/.default'
    )

    expect(oidcMocks.refreshTokenGrant).toHaveBeenCalledWith(
      { issuer: 'workforce-tenant' },
      'refresh-token',
      { scope: 'api://other/.default offline_access' }
    )
    expect(tokenSet).toMatchObject({
      scope: 'api://other/.default',
      accessToken: 'other-token',
      refreshToken: null
    })
  })

  test('rejects a refresh that returns no access token', async () => {
    oidcMocks.refreshTokenGrant.mockResolvedValue({ expires_in: 3600 })

    await expect(
      refreshAccessToken('refresh-token', 'api://other/.default')
    ).rejects.toMatchObject({ reason: 'missing_access_token' })
  })

  test('returns no token set when sign-in issues no access token, and assumes a short lifetime when none is given', async () => {
    config.set('backendServices.referenceData.url', 'https://backend.test')
    config.set('backendServices.referenceData.scope', 'api://rds/.default')
    const session = new Map()
    const request = {
      url: { search: '?code=authorization-code&state=state-value' },
      yar: {
        get: (key) => session.get(key),
        set: (key, value) => session.set(key, value),
        clear: (key) => session.delete(key)
      }
    }
    oidcMocks.authorizationCodeGrant.mockResolvedValueOnce({
      claims: validClaims
    })
    await createAuthorizationUrl(request)
    const withoutToken = await completeAuthorization(request)

    oidcMocks.refreshTokenGrant.mockResolvedValue({
      access_token: 'other-token'
    })
    const refreshed = await refreshAccessToken(
      'refresh-token',
      'api://other/.default'
    )

    expect(withoutToken.tokenSet).toBeNull()
    expect(refreshed.expiresAt).toBeLessThanOrEqual(Date.now() + 300 * 1000)
  })

  test('warns at start-up about a backend service URL without its API scope', () => {
    config.set('backendServices.referenceData.url', 'https://backend.test')
    const logger = createLogger()
    vi.spyOn(logger, 'isLevelEnabled').mockReturnValue(true)
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

    assertAuthenticationConfiguration()

    expect(warn).toHaveBeenCalledWith(
      '[AUTH][CONFIG][assertAuthenticationConfiguration][BACKEND-SCOPE-MISSING][{"services":["referenceData"]}]'
    )
    vi.restoreAllMocks()
  })

  test('maps a backend API scope to the .default scope the client credentials grant needs', () => {
    expect(appTokenScope('api://crs/access_as_internal_user')).toBe(
      'api://crs/.default'
    )
    expect(appTokenScope('api://crs')).toBe('api://crs/.default')
    expect(appTokenScope(`${clientId}/.default`)).toBe(`${clientId}/.default`)
  })

  test("gets the Admin app's own access token with the client credentials grant", async () => {
    oidcMocks.clientCredentialsGrant.mockResolvedValue({
      access_token: 'app-token',
      expires_in: 3600
    })

    const token = await requestAppAccessToken('api://crs/access_as_user')

    expect(oidcMocks.clientCredentialsGrant).toHaveBeenCalledWith(
      { issuer: 'workforce-tenant' },
      { scope: 'api://crs/.default' }
    )
    expect(token.accessToken).toBe('app-token')
    expect(token.expiresAt).toBeGreaterThan(Date.now() + 3500 * 1000)

    oidcMocks.clientCredentialsGrant.mockResolvedValue({ expires_in: 3600 })
    await expect(
      requestAppAccessToken('api://crs/.default')
    ).rejects.toMatchObject({ reason: 'missing_access_token' })
  })

  test('signs in without an API scope and warns at start-up when the app token is used', async () => {
    config.set('backendServices.tokenSource', 'app')
    config.set('backendServices.referenceData.url', 'https://backend.test')
    config.set('backendServices.referenceData.scope', 'api://rds/.default')
    oidcMocks.authorizationCodeGrant.mockResolvedValue({
      claims: validClaims,
      access_token: 'graph-token',
      expires_in: 3600
    })
    const session = new Map()
    const request = {
      url: { search: '?code=authorization-code&state=state-value' },
      yar: {
        get: (key) => session.get(key),
        set: (key, value) => session.set(key, value),
        clear: (key) => session.delete(key)
      }
    }
    const logger = createLogger()
    vi.spyOn(logger, 'isLevelEnabled').mockReturnValue(true)
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

    assertAuthenticationConfiguration()
    await createAuthorizationUrl(request)
    const { tokenSet } = await completeAuthorization(request)

    expect(warn).toHaveBeenCalledWith(
      '[AUTH][CONFIG][assertAuthenticationConfiguration][BACKEND-APP-TOKEN][{"services":["referenceData"]}]'
    )
    expect(oidcMocks.buildAuthorizationUrl.mock.calls[0][1].scope).toBe(
      'openid profile email'
    )
    expect(tokenSet).toBeNull()
    vi.restoreAllMocks()
  })

  test('uses state, nonce and PKCE through the authorization-code callback', async () => {
    const session = new Map([['authReturnTo', '/users?page=2']])
    const request = {
      url: { search: '?code=authorization-code&state=state-value' },
      yar: {
        get: (key) => session.get(key),
        set: (key, value) => session.set(key, value),
        clear: (key) => session.delete(key)
      }
    }

    await createAuthorizationUrl(request)
    const transaction = session.get('entraAuthTransaction')
    const parameters = oidcMocks.buildAuthorizationUrl.mock.calls[0][1]

    expect(parameters).toMatchObject({
      state: 'state-value',
      nonce: 'nonce-value',
      code_challenge: 'challenge-value',
      code_challenge_method: 'S256'
    })
    expect(transaction).toMatchObject({
      state: 'state-value',
      nonce: 'nonce-value',
      codeVerifier: 'verifier-value',
      returnTo: '/users?page=2'
    })
    expect(session.has('authReturnTo')).toBe(false)

    const result = await completeAuthorization(request)

    expect(oidcMocks.authorizationCodeGrant).toHaveBeenCalledWith(
      { issuer: 'workforce-tenant' },
      expect.objectContaining({
        search: '?code=authorization-code&state=state-value'
      }),
      {
        expectedState: 'state-value',
        expectedNonce: 'nonce-value',
        pkceCodeVerifier: 'verifier-value'
      }
    )
    expect(result).toMatchObject({
      account: { roleKeys: ['helpline'] },
      returnTo: '/users?page=2'
    })
  })

  test('validates identity claims and maps multiple assigned roles', () => {
    const account = validateIdentityClaims({
      ...validClaims(),
      roles: ['helpline', 'compliance']
    })

    expect(account).toMatchObject({
      userId: objectId,
      roleKeys: ['helpline', 'compliance'],
      name: 'Admin User',
      email: 'admin@example.test'
    })
  })

  test.each(['ServiceManager', 'Service.Manager', 'Service Manager'])(
    'maps the app role value %s to Service Manager',
    (value) => {
      expect(
        validateIdentityClaims({ ...validClaims(), roles: [value] }).roleKeys
      ).toEqual(['service-manager'])
    }
  )

  test.each([
    ['MMO-CRS-Service-Management', 'service-manager'],
    ['MMO-CRS-Support-Admin', 'service-manager'],
    ['MMO-CRS-Vessel-Licence-Management', 'fishing-vessel-licensing'],
    ['MMO-CRS-User-Management', 'fishing-vessel-licensing'],
    ['MMO-CRS-Helpline-Team', 'helpline'],
    ['MMO-CRS-Compliance-Team', 'compliance'],
    ['MMO-CRS-Operations-Team', 'other-operations']
  ])('maps the Entra app role %s to %s', (value, roleKey) => {
    expect(
      validateIdentityClaims({ ...validClaims(), roles: [value] }).roleKeys
    ).toEqual([roleKey])
  })

  test('combines Entra app roles that grant the same Admin role', () => {
    expect(
      validateIdentityClaims({
        ...validClaims(),
        roles: ['MMO-CRS-Service-Management', 'MMO-CRS-Support-Admin']
      }).roleKeys
    ).toEqual(['service-manager'])
  })

  test('ignores unrecognised role values when a recognised role is present', () => {
    const account = validateIdentityClaims({
      ...validClaims(),
      roles: ['Helpline', 'Some.Other.App.Role']
    })

    expect(account.roleKeys).toEqual(['helpline'])
    expect(account.ignoredRoleValues).toEqual(['Some.Other.App.Role'])
  })

  test.each([
    [{ roles: [] }, 'missing_or_ambiguous_role'],
    [{ roles: ['not-an-admin-role'] }, 'unrecognised_role'],
    [{ aud: 'wrong-client-id' }, 'invalid_identity_token_claims'],
    [
      { tid: '44444444-4444-4444-8444-444444444444' },
      'invalid_identity_token_claims'
    ],
    [
      { exp: Math.floor(Date.now() / 1000) - 120 },
      'invalid_identity_token_claims'
    ],
    [{ oid: 'not-an-object-id' }, 'invalid_identity_token_claims']
  ])('rejects invalid token claims (%j)', (overrides, reason) => {
    expect(() =>
      validateIdentityClaims({ ...validClaims(), ...overrides })
    ).toThrowError(expect.objectContaining({ reason }))
  })

  test('names the token claim checks that failed', () => {
    expect(() =>
      validateIdentityClaims({
        ...validClaims(),
        aud: 'wrong-client-id',
        oid: 'not-an-object-id'
      })
    ).toThrowError(expect.objectContaining({ failedChecks: ['aud', 'oid'] }))
  })

  test('rejects a callback with an expired authorization transaction', async () => {
    const request = {
      yar: {
        get: () => ({
          state: 'old-state',
          nonce: 'old-nonce',
          codeVerifier: 'old-verifier',
          createdAt: Date.now() - 11 * 60 * 1000
        }),
        clear: vi.fn()
      }
    }

    await expect(completeAuthorization(request)).rejects.toMatchObject({
      reason: 'invalid_or_expired_transaction'
    })
    expect(request.yar.clear).toHaveBeenCalledWith('entraAuthTransaction')
  })

  test('requires every Entra configuration value and a secure session secret', () => {
    expect(assertAuthenticationConfiguration).not.toThrow()

    config.set('authentication.entra.clientId', null)
    expect(assertAuthenticationConfiguration).toThrow(
      'Entra authentication is missing: ENTRA_CLIENT_ID'
    )

    config.set('authentication.entra.clientId', clientId)
    config.set('session.cookie.password', 'short')
    expect(assertAuthenticationConfiguration).toThrow(
      'SESSION_COOKIE_PASSWORD must be a unique secret of at least 32 characters'
    )
  })

  test('rejects redirect URIs that do not match the registered paths and origin', () => {
    config.set(
      'authentication.entra.redirectUri',
      'http://localhost:3000/not-the-callback'
    )
    expect(assertAuthenticationConfiguration).toThrow(
      'ENTRA_REDIRECT_URI must be a secure URL ending in /auth/openid/return'
    )

    config.set('authentication.entra.redirectUri', redirectUri)
    config.set(
      'authentication.entra.postLogoutRedirectUri',
      'https://elsewhere.example.test/'
    )
    expect(assertAuthenticationConfiguration).toThrow(
      'Entra redirect URIs must share the same origin'
    )
  })

  test('omits the post-logout redirect from Entra sign-out unless configured', async () => {
    oidcMocks.buildEndSessionUrl.mockReturnValue(
      new URL('https://login.microsoftonline.com/logout')
    )

    await createLogoutUrl()
    config.set(
      'authentication.entra.postLogoutRedirectUri',
      'http://localhost:3000/'
    )
    await createLogoutUrl()

    expect(oidcMocks.buildEndSessionUrl.mock.calls[0][1]).toEqual({
      client_id: clientId
    })
    expect(oidcMocks.buildEndSessionUrl.mock.calls[1][1]).toEqual({
      client_id: clientId,
      post_logout_redirect_uri: 'http://localhost:3000/'
    })
  })

  test.each([
    ['authentication.entra.clientId', null, 'missing_entra_settings'],
    ['authentication.entra.tenantId', 'bad', 'invalid_entra_settings'],
    ['session.cookie.password', 'short', 'insecure_session_cookie_secret'],
    ['authentication.entra.redirectUri', 'not a url', 'invalid_redirect_uri']
  ])('logs a fixed reason code when %s is invalid', (key, value, reason) => {
    const error = vi.spyOn(createLogger(), 'error').mockImplementation(() => {})
    config.set(key, value)

    expect(assertAuthenticationConfiguration).toThrow()
    expect(error).toHaveBeenCalledWith(
      `[AUTH][CONFIG][assertAuthenticationConfiguration][FAILURE][{"mode":"workforce","reason":"${reason}"}]`
    )
    error.mockRestore()
  })

  test('logs mock_mode_not_permitted and insecure_session_cookie_flag reasons', () => {
    const error = vi.spyOn(createLogger(), 'error').mockImplementation(() => {})
    config.set('isProduction', true)
    config.set('session.cookie.secure', false)
    expect(assertAuthenticationConfiguration).toThrow()

    config.set('authentication.mode', 'mock')
    config.set('isTest', false)
    vi.stubEnv('AWS_EMF_ENVIRONMENT', 'Dev')
    vi.stubEnv('NODE_ENV', 'production')
    expect(assertAuthenticationConfiguration).toThrow()

    const messages = error.mock.calls.map(([message]) => message)
    expect(messages[0]).toContain('"reason":"insecure_session_cookie_flag"')
    expect(messages[1]).toContain('"reason":"mock_mode_not_permitted"')
    error.mockRestore()
  })

  test('requires secure session cookies in production', () => {
    config.set('isProduction', true)
    config.set('session.cookie.secure', false)

    expect(assertAuthenticationConfiguration).toThrow(
      'SESSION_COOKIE_SECURE must be enabled in production'
    )
  })

  describe('provider requests', () => {
    const providerFetch = async () => {
      await createLogoutUrl()
      return oidcMocks.discovery.mock.calls[0][4][customFetch]
    }

    beforeEach(() => {
      undiciMocks.fetch.mockReset()
      undiciMocks.agents.length = 0
      for (const name of [
        'CDP_HTTPS_PROXY',
        'HTTPS_PROXY',
        'CDP_HTTP_PROXY',
        'HTTP_PROXY'
      ]) {
        vi.stubEnv(name, '')
      }
      oidcMocks.buildEndSessionUrl.mockReturnValue(
        new URL('https://login.microsoftonline.com/logout')
      )
    })

    test('calls Entra directly when no proxy is configured', async () => {
      const directFetch = vi.fn().mockResolvedValue('direct')
      vi.stubGlobal('fetch', directFetch)

      const result = await (await providerFetch())('https://entra.test', {})

      expect(result).toBe('direct')
      expect(undiciMocks.fetch).not.toHaveBeenCalled()
    })

    test('routes Entra requests through the configured proxy and reuses the agent', async () => {
      config.set('httpProxy', 'http://proxy.test:3128')
      undiciMocks.fetch.mockResolvedValue('proxied')
      const fetchViaProvider = await providerFetch()

      await fetchViaProvider('https://entra.test/one', { method: 'GET' })
      await fetchViaProvider('https://entra.test/two', { method: 'GET' })
      config.set('httpProxy', 'http://other-proxy.test:3128')
      await fetchViaProvider('https://entra.test/three', { method: 'GET' })
      await closeEntraClient()

      expect(undiciMocks.agents.map((agent) => agent.uri)).toEqual([
        'http://proxy.test:3128',
        'http://other-proxy.test:3128'
      ])
      expect(undiciMocks.fetch).toHaveBeenCalledWith('https://entra.test/one', {
        method: 'GET',
        dispatcher: undiciMocks.agents[0]
      })
      expect(undiciMocks.agents[0].close).toHaveBeenCalled()
      expect(undiciMocks.agents[1].close).toHaveBeenCalled()
    })
  })

  test('retries metadata discovery after a failure', async () => {
    oidcMocks.discovery
      .mockRejectedValueOnce(new Error('Entra unavailable'))
      .mockResolvedValueOnce({ issuer: 'workforce-tenant' })
    oidcMocks.buildEndSessionUrl.mockReturnValue(
      new URL('https://login.microsoftonline.com/logout')
    )

    await expect(createLogoutUrl()).rejects.toThrow('Entra unavailable')
    await expect(createLogoutUrl()).resolves.toBeInstanceOf(URL)
    expect(oidcMocks.discovery).toHaveBeenCalledTimes(2)
  })

  test('rejects a callback without an ID token', async () => {
    oidcMocks.authorizationCodeGrant.mockResolvedValue({ claims: () => null })
    const session = new Map([
      [
        'entraAuthTransaction',
        {
          state: 's',
          nonce: 'n',
          codeVerifier: 'v',
          createdAt: Date.now()
        }
      ]
    ])
    const request = {
      url: { search: '?code=c&state=s' },
      yar: {
        get: (key) => session.get(key),
        clear: (key) => session.delete(key)
      }
    }

    await expect(completeAuthorization(request)).rejects.toMatchObject({
      reason: 'missing_identity_token'
    })
  })

  test('only allows mock authentication locally or in tests', () => {
    config.set('authentication.mode', 'mock')
    expect(assertAuthenticationConfiguration).not.toThrow()

    config.set('isTest', false)
    vi.stubEnv('AWS_EMF_ENVIRONMENT', 'Dev')
    vi.stubEnv('NODE_ENV', 'production')
    expect(assertAuthenticationConfiguration).toThrow(
      'Mock authentication is only permitted locally or in tests'
    )
  })

  test.each([
    ['authentication.entra.tenantId', 'ENTRA_TENANT_ID must be a GUID'],
    ['authentication.entra.clientId', 'ENTRA_CLIENT_ID must be a GUID']
  ])('rejects a malformed %s', (key, message) => {
    config.set(key, 'not-a-guid')
    expect(assertAuthenticationConfiguration).toThrow(message)
  })

  test.each([
    ['not a url', 'ENTRA_REDIRECT_URI must be an absolute URL'],
    [
      'http://admin.example.test/auth/openid/return',
      'ENTRA_REDIRECT_URI must be a secure URL'
    ],
    [
      'https://admin.example.test/auth/openid/return?x=1',
      'ENTRA_REDIRECT_URI must be a secure URL'
    ]
  ])('rejects the redirect URI %s', (value, message) => {
    config.set('authentication.entra.redirectUri', value)
    expect(assertAuthenticationConfiguration).toThrow(message)
  })
})
