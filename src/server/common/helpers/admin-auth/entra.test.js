import { beforeEach, describe, expect, test, vi } from 'vitest'

import { config } from '#/config/config.js'

const oidcMocks = vi.hoisted(() => ({
  authorizationCodeGrant: vi.fn(),
  buildAuthorizationUrl: vi.fn(),
  discovery: vi.fn(),
  randomNonce: vi.fn(),
  randomPKCECodeVerifier: vi.fn(),
  randomState: vi.fn(),
  calculatePKCECodeChallenge: vi.fn(),
  buildEndSessionUrl: vi.fn()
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
  buildEndSessionUrl: oidcMocks.buildEndSessionUrl
}))

import {
  assertAuthenticationConfiguration,
  completeAuthorization,
  closeEntraClient,
  createAuthorizationUrl,
  createLogoutUrl,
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

  test('requires secure session cookies in production', () => {
    config.set('isProduction', true)
    config.set('session.cookie.secure', false)

    expect(assertAuthenticationConfiguration).toThrow(
      'SESSION_COOKIE_SECURE must be enabled in production'
    )
  })
})
