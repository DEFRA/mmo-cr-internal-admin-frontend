import * as oidc from 'openid-client'
import { ProxyAgent, fetch as undiciFetch } from 'undici'

import { config } from '#/config/config.js'
import { roleForClaim } from './admin-user.js'

const TRANSACTION_KEY = 'entraAuthTransaction'
const TRANSACTION_MAX_AGE_MS = 10 * 60 * 1000
const CLOCK_SKEW_SECONDS = 60
const GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_SESSION_PASSWORD =
  'the-password-must-be-at-least-32-characters-long'
export const CALLBACK_PATH = '/auth/openid/return'

let clientConfigurationPromise
let proxyAgent
let proxyUri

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
    clientConfigurationPromise = oidc
      .discovery(
        authority,
        clientId,
        undefined,
        oidc.ClientSecretPost(clientSecret),
        { [oidc.customFetch]: providerFetch, timeout: 10000 }
      )
      .catch((error) => {
        clientConfigurationPromise = undefined
        throw error
      })
  }

  return clientConfigurationPromise
}

export function assertAuthenticationConfiguration() {
  const mode = config.get('authentication.mode')
  if (mode === 'mock') {
    const isLocal =
      config.get('isTest') ||
      process.env.AWS_EMF_ENVIRONMENT === 'Local' ||
      process.env.NODE_ENV === undefined
    if (!isLocal) {
      throw new Error(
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
    throw new Error(`Entra authentication is missing: ${missing.join(', ')}`)
  }

  assertSessionSecurity()

  if (!GUID_PATTERN.test(settings.tenantId)) {
    throw new Error('ENTRA_TENANT_ID must be a GUID')
  }
  if (!GUID_PATTERN.test(settings.clientId)) {
    throw new Error('ENTRA_CLIENT_ID must be a GUID')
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
      throw new Error('Entra redirect URIs must share the same origin')
    }
  }
}

function assertSessionSecurity() {
  const sessionPassword = config.get('session.cookie.password')
  if (
    sessionPassword.length < 32 ||
    sessionPassword === DEFAULT_SESSION_PASSWORD
  ) {
    throw new Error(
      'SESSION_COOKIE_PASSWORD must be a unique secret of at least 32 characters'
    )
  }

  if (config.get('isProduction') && !config.get('session.cookie.secure')) {
    throw new Error('SESSION_COOKIE_SECURE must be enabled in production')
  }
}

function registeredUri(name, value, expectedPath) {
  const requirement = expectedPath ? ` ending in ${expectedPath}` : ''
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} must be an absolute URL${requirement}`)
  }

  const allowHttpLocalhost =
    !config.get('isProduction') &&
    ['localhost', '127.0.0.1'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' &&
      !(allowHttpLocalhost && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (expectedPath && url.pathname !== expectedPath)
  ) {
    throw new Error(`${name} must be a secure URL${requirement}`)
  }

  return url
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
    scope: 'openid profile email',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256'
  })
}

function consumeTransaction(request) {
  const transaction = request.yar.get(TRANSACTION_KEY)
  request.yar.clear(TRANSACTION_KEY)
  const age = Number.isSafeInteger(transaction?.createdAt)
    ? Date.now() - transaction.createdAt
    : Number.NaN

  if (
    !transaction ||
    typeof transaction.state !== 'string' ||
    typeof transaction.nonce !== 'string' ||
    typeof transaction.codeVerifier !== 'string' ||
    !Number.isSafeInteger(transaction.createdAt) ||
    age < 0 ||
    age > TRANSACTION_MAX_AGE_MS
  ) {
    throw new EntraAuthenticationError('invalid_or_expired_transaction')
  }

  return transaction
}

function roleValuesForLog(values) {
  return values
    .filter((value) => typeof value === 'string')
    .slice(0, 20)
    .map((value) => value.slice(0, 64))
}

export function validateIdentityClaims(claims) {
  const { tenantId, clientId } = entraSettings()
  const nowSeconds = Math.floor(Date.now() / 1000)
  const expectedIssuer = `https://login.microsoftonline.com/${tenantId}/v2.0`
  const audience = [claims.aud].flat()
  const roles = Array.isArray(claims.roles) ? claims.roles : []

  if (
    typeof claims.tid !== 'string' ||
    claims.tid.toLowerCase() !== tenantId.toLowerCase() ||
    typeof claims.iss !== 'string' ||
    claims.iss.toLowerCase() !== expectedIssuer.toLowerCase() ||
    !audience.includes(clientId) ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp + CLOCK_SKEW_SECONDS < nowSeconds ||
    typeof claims.oid !== 'string' ||
    !GUID_PATTERN.test(claims.oid)
  ) {
    throw new EntraAuthenticationError('invalid_identity_token_claims')
  }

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

  const name = typeof claims.name === 'string' ? claims.name.trim() : ''
  const preferredUsername =
    typeof claims.preferred_username === 'string'
      ? claims.preferred_username
      : ''
  const email = typeof claims.email === 'string' ? claims.email : ''

  return {
    userId: claims.oid,
    name: name || preferredUsername || 'Admin user',
    email: email || preferredUsername,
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

  return {
    account: validateIdentityClaims(claims),
    returnTo: transaction.returnTo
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
  clientConfigurationPromise = undefined
  const currentAgent = proxyAgent
  proxyAgent = undefined
  proxyUri = undefined
  await currentAgent?.close()
}
