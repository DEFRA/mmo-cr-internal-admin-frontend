import * as oidc from 'openid-client'
import { ProxyAgent, fetch as undiciFetch } from 'undici'

import { config } from '#/config/config.js'
import { roleForClaim } from './admin-user.js'
import { authLog, durationSince, providerErrorDetails } from './auth-log.js'
import {
  servicesMissingScope,
  servicesUsingAppToken,
  signInApiScope
} from '../backend/services.js'

const ENTRA = 'ENTRA'
const CONFIG = 'CONFIG'
const SUCCESS = 'SUCCESS'
const FAILURE = 'FAILURE'
const TRANSACTION_KEY = 'entraAuthTransaction'
const IDENTITY_SCOPES = ['openid', 'profile', 'email']
const DEFAULT_ACCESS_TOKEN_LIFETIME_SECONDS = 300
const TRANSACTION_MAX_AGE_MS = 10 * 60 * 1000
const CLOCK_SKEW_SECONDS = 60
const GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_SESSION_PASSWORD =
  'the-password-must-be-at-least-32-characters-long'
const MIN_SESSION_PASSWORD_LENGTH = 32
const MAX_LOGGED_ROLE_VALUES = 20
const MAX_LOGGED_ROLE_VALUE_LENGTH = 64
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1'])
export const CALLBACK_PATH = '/auth/openid/return'

let clientConfigurationPromise = null
let proxyAgent = null
let proxyUri = null

export class EntraAuthenticationError extends Error {
  constructor(reason) {
    super(reason)
    this.name = 'EntraAuthenticationError'
    this.reason = reason
  }
}

function entraSettings() {
  return config.get('authentication.entra')
}

function configuredProxyUri() {
  return (
    config.get('httpProxy') ||
    process.env.CDP_HTTPS_PROXY ||
    process.env.HTTPS_PROXY ||
    process.env.CDP_HTTP_PROXY ||
    process.env.HTTP_PROXY ||
    null
  )
}

function providerFetch(url, options) {
  const uri = configuredProxyUri()
  if (!uri) {
    return globalThis.fetch(url, options)
  }

  if (!proxyAgent || proxyUri !== uri) {
    proxyAgent?.close()
    proxyAgent = new ProxyAgent({ uri })
    proxyUri = uri
  }

  return undiciFetch(url, { ...options, dispatcher: proxyAgent })
}

async function clientConfiguration() {
  if (!clientConfigurationPromise) {
    const { tenantId, clientId, clientSecret } = entraSettings()
    const authority = new URL(
      `https://login.microsoftonline.com/${tenantId}/v2.0`
    )
    const startedAt = Date.now()
    clientConfigurationPromise = oidc
      .discovery(
        authority,
        clientId,
        undefined,
        oidc.ClientSecretPost(clientSecret),
        { [oidc.customFetch]: providerFetch, timeout: 10000 }
      )
      .then((configuration) => {
        authLog('info', ENTRA, 'clientConfiguration', SUCCESS, {
          proxy: Boolean(configuredProxyUri()),
          durationMs: durationSince(startedAt)
        })
        return configuration
      })
      .catch((error) => {
        clientConfigurationPromise = null
        authLog('error', ENTRA, 'clientConfiguration', FAILURE, {
          proxy: Boolean(configuredProxyUri()),
          ...providerErrorDetails(error),
          durationMs: durationSince(startedAt)
        })
        throw error
      })
  }

  return clientConfigurationPromise
}

function configError(reason, message) {
  return Object.defineProperty(new Error(message), 'configReason', {
    value: reason,
    enumerable: false
  })
}

export function assertAuthenticationConfiguration() {
  const mode = config.get('authentication.mode')
  try {
    validateAuthenticationConfiguration(mode)
  } catch (error) {
    // Only a fixed reason code is logged, never the error message.
    authLog('error', CONFIG, 'assertAuthenticationConfiguration', FAILURE, {
      mode,
      reason: error.configReason ?? 'invalid_configuration'
    })
    throw error
  }

  if (mode !== 'mock') {
    const missingScope = servicesMissingScope()
    if (missingScope.length) {
      authLog(
        'warn',
        CONFIG,
        'assertAuthenticationConfiguration',
        'BACKEND-SCOPE-MISSING',
        { services: missingScope }
      )
    }
    const appTokenServices = servicesUsingAppToken()
    if (appTokenServices.length) {
      authLog(
        'warn',
        CONFIG,
        'assertAuthenticationConfiguration',
        'BACKEND-APP-TOKEN',
        { services: appTokenServices }
      )
    }
  }

  authLog('info', CONFIG, 'assertAuthenticationConfiguration', SUCCESS, {
    mode
  })
}

function validateAuthenticationConfiguration(mode) {
  if (mode === 'mock') {
    const isLocal =
      config.get('isTest') ||
      process.env.AWS_EMF_ENVIRONMENT === 'Local' ||
      process.env.NODE_ENV === undefined
    if (!isLocal) {
      throw configError(
        'mock_mode_not_permitted',
        'Mock authentication is only permitted locally or in tests'
      )
    }
    return
  }

  const settings = entraSettings()
  const missing = Object.entries({
    ENTRA_TENANT_ID: settings.tenantId,
    ENTRA_CLIENT_ID: settings.clientId,
    ENTRA_CLIENT_SECRET: settings.clientSecret,
    ENTRA_REDIRECT_URI: settings.redirectUri
  })
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name)

  if (missing.length) {
    throw configError(
      'missing_entra_settings',
      `Entra authentication is missing: ${missing.join(', ')}`
    )
  }

  assertSessionSecurity()

  if (!GUID_PATTERN.test(settings.tenantId)) {
    throw configError(
      'invalid_entra_settings',
      'ENTRA_TENANT_ID must be a GUID'
    )
  }
  if (!GUID_PATTERN.test(settings.clientId)) {
    throw configError(
      'invalid_entra_settings',
      'ENTRA_CLIENT_ID must be a GUID'
    )
  }

  const callback = registeredUri(
    'ENTRA_REDIRECT_URI',
    settings.redirectUri,
    CALLBACK_PATH
  )
  if (settings.postLogoutRedirectUri?.trim()) {
    const postLogout = registeredUri(
      'ENTRA_POST_LOGOUT_REDIRECT_URI',
      settings.postLogoutRedirectUri
    )
    if (callback.origin !== postLogout.origin) {
      throw configError(
        'invalid_redirect_uri',
        'Entra redirect URIs must share the same origin'
      )
    }
  }
}

function assertSessionSecurity() {
  const sessionPassword = config.get('session.cookie.password')
  if (
    sessionPassword.length < MIN_SESSION_PASSWORD_LENGTH ||
    sessionPassword === DEFAULT_SESSION_PASSWORD
  ) {
    throw configError(
      'insecure_session_cookie_secret',
      'SESSION_COOKIE_PASSWORD must be a unique secret of at least 32 characters'
    )
  }

  if (config.get('isProduction') && !config.get('session.cookie.secure')) {
    throw configError(
      'insecure_session_cookie_flag',
      'SESSION_COOKIE_SECURE must be enabled in production'
    )
  }
}

function hasAllowedProtocol(url) {
  if (url.protocol === 'https:') {
    return true
  }
  return (
    url.protocol === 'http:' &&
    !config.get('isProduction') &&
    LOCAL_HOSTNAMES.has(url.hostname)
  )
}

function hasExtraUrlParts(url) {
  return Boolean(url.username || url.password || url.search || url.hash)
}

function parseUrl(value) {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

function registeredUri(name, value, expectedPath) {
  const requirement = expectedPath ? ` ending in ${expectedPath}` : ''
  const url = parseUrl(value)
  if (!url) {
    throw configError(
      'invalid_redirect_uri',
      `${name} must be an absolute URL${requirement}`
    )
  }

  const wrongPath = Boolean(expectedPath) && url.pathname !== expectedPath
  if (!hasAllowedProtocol(url) || hasExtraUrlParts(url) || wrongPath) {
    throw configError(
      'invalid_redirect_uri',
      `${name} must be a secure URL${requirement}`
    )
  }

  return url
}

function signInScopes() {
  const apiScope = signInApiScope()
  return [
    ...IDENTITY_SCOPES,
    ...(apiScope ? ['offline_access', apiScope] : [])
  ].join(' ')
}

function accessTokenFrom(tokens, scope) {
  if (typeof tokens?.access_token !== 'string' || !tokens.access_token) {
    return null
  }
  const lifetime = Number.isFinite(tokens.expires_in)
    ? tokens.expires_in
    : DEFAULT_ACCESS_TOKEN_LIFETIME_SECONDS
  return {
    scope,
    accessToken: tokens.access_token,
    expiresAt: Date.now() + lifetime * 1000,
    refreshToken:
      typeof tokens.refresh_token === 'string' ? tokens.refresh_token : null
  }
}

/**
 * Exchanges the signed-in user's refresh token for a staff access token for
 * another backend API scope (or a fresh one for the same scope).
 */
export async function refreshAccessToken(refreshToken, scope) {
  const configuration = await clientConfiguration()
  const tokens = await oidc.refreshTokenGrant(configuration, refreshToken, {
    scope: `${scope} offline_access`
  })
  const tokenSet = accessTokenFrom(tokens, scope)
  if (!tokenSet) {
    throw new EntraAuthenticationError('missing_access_token')
  }
  return tokenSet
}

// The client credentials grant only accepts `<resource>/.default`, so a
// delegated scope such as `api://<app-id>/access_as_user` is mapped to it.
export function appTokenScope(scope) {
  if (scope.endsWith('/.default')) {
    return scope
  }
  const schemeEnd = scope.indexOf('://')
  const pathStart = schemeEnd === -1 ? 0 : schemeEnd + 3
  const lastSlash = scope.lastIndexOf('/')
  const resource = lastSlash > pathStart ? scope.slice(0, lastSlash) : scope
  return `${resource}/.default`
}

/**
 * Gets the Admin app's own access token for a backend API (client
 * credentials). It carries no staff user identity or user roles.
 */
export async function requestAppAccessToken(scope) {
  const configuration = await clientConfiguration()
  const tokens = await oidc.clientCredentialsGrant(configuration, {
    scope: appTokenScope(scope)
  })
  const tokenSet = accessTokenFrom(tokens, scope)
  if (!tokenSet) {
    throw new EntraAuthenticationError('missing_access_token')
  }
  return { accessToken: tokenSet.accessToken, expiresAt: tokenSet.expiresAt }
}

export async function createAuthorizationUrl(request) {
  const configuration = await clientConfiguration()
  const state = oidc.randomState()
  const nonce = oidc.randomNonce()
  const codeVerifier = oidc.randomPKCECodeVerifier()
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier)

  request.yar.set(TRANSACTION_KEY, {
    state,
    nonce,
    codeVerifier,
    createdAt: Date.now(),
    returnTo: request.yar.get('authReturnTo') ?? '/'
  })
  request.yar.clear('authReturnTo')

  return oidc.buildAuthorizationUrl(configuration, {
    client_id: entraSettings().clientId,
    redirect_uri: entraSettings().redirectUri,
    response_type: 'code',
    scope: signInScopes(),
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256'
  })
}

function isValidTransaction(transaction, now = Date.now()) {
  if (!transaction || !Number.isSafeInteger(transaction.createdAt)) {
    return false
  }
  const age = now - transaction.createdAt
  return (
    ['state', 'nonce', 'codeVerifier'].every(
      (field) => typeof transaction[field] === 'string'
    ) &&
    age >= 0 &&
    age <= TRANSACTION_MAX_AGE_MS
  )
}

function consumeTransaction(request) {
  const transaction = request.yar.get(TRANSACTION_KEY)
  request.yar.clear(TRANSACTION_KEY)

  if (!isValidTransaction(transaction)) {
    throw new EntraAuthenticationError('invalid_or_expired_transaction')
  }

  return transaction
}

function roleValuesForLog(values) {
  return values
    .filter((value) => typeof value === 'string')
    .slice(0, MAX_LOGGED_ROLE_VALUES)
    .map((value) => value.slice(0, MAX_LOGGED_ROLE_VALUE_LENGTH))
}

const sameText = (actual, expected) =>
  typeof actual === 'string' && actual.toLowerCase() === expected.toLowerCase()

const stringClaim = (value) => (typeof value === 'string' ? value.trim() : '')

function failedTokenClaimChecks(claims, { tenantId, clientId }) {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const checks = {
    tid: sameText(claims.tid, tenantId),
    iss: sameText(
      claims.iss,
      `https://login.microsoftonline.com/${tenantId}/v2.0`
    ),
    aud: [claims.aud].flat().includes(clientId),
    exp:
      Number.isSafeInteger(claims.exp) &&
      claims.exp + CLOCK_SKEW_SECONDS >= nowSeconds,
    oid: typeof claims.oid === 'string' && GUID_PATTERN.test(claims.oid)
  }
  return Object.keys(checks).filter((name) => !checks[name])
}

function assignedRoles(roles) {
  if (roles.length === 0) {
    throw new EntraAuthenticationError('missing_or_ambiguous_role')
  }

  const roleKeys = [
    ...new Set(roles.map((value) => roleForClaim(value)?.key).filter(Boolean))
  ]
  const ignoredRoleValues = roleValuesForLog(
    roles.filter((value) => !roleForClaim(value))
  )
  if (roleKeys.length === 0) {
    const error = new EntraAuthenticationError('unrecognised_role')
    error.roleValues = ignoredRoleValues
    throw error
  }

  return { roleKeys, ignoredRoleValues }
}

export function validateIdentityClaims(claims) {
  const failedChecks = failedTokenClaimChecks(claims, entraSettings())
  if (failedChecks.length) {
    const error = new EntraAuthenticationError('invalid_identity_token_claims')
    error.failedChecks = failedChecks
    throw error
  }

  const { roleKeys, ignoredRoleValues } = assignedRoles(
    Array.isArray(claims.roles) ? claims.roles : []
  )
  const preferredUsername = stringClaim(claims.preferred_username)
  const email = stringClaim(claims.email) || preferredUsername

  return {
    userId: claims.oid,
    name: stringClaim(claims.name) || preferredUsername || 'Admin user',
    email,
    roleKeys,
    ignoredRoleValues,
    expiresAt: claims.exp * 1000
  }
}

export async function completeAuthorization(request) {
  const transaction = consumeTransaction(request)
  const configuration = await clientConfiguration()
  const currentUrl = new URL(entraSettings().redirectUri)
  currentUrl.search = request.url.search

  const tokens = await oidc.authorizationCodeGrant(configuration, currentUrl, {
    expectedState: transaction.state,
    expectedNonce: transaction.nonce,
    pkceCodeVerifier: transaction.codeVerifier
  })
  const claims = tokens.claims()

  if (!claims) {
    throw new EntraAuthenticationError('missing_identity_token')
  }

  const apiScope = signInApiScope()
  return {
    account: validateIdentityClaims(claims),
    returnTo: transaction.returnTo,
    tokenSet: apiScope ? accessTokenFrom(tokens, apiScope) : null
  }
}

export async function createLogoutUrl() {
  const configuration = await clientConfiguration()
  const { clientId, postLogoutRedirectUri } = entraSettings()
  const parameters = { client_id: clientId }
  if (postLogoutRedirectUri?.trim()) {
    parameters.post_logout_redirect_uri = postLogoutRedirectUri
  }
  return oidc.buildEndSessionUrl(configuration, parameters)
}

export async function closeEntraClient() {
  clientConfigurationPromise = null
  const currentAgent = proxyAgent
  proxyAgent = null
  proxyUri = null
  await currentAgent?.close()
}
