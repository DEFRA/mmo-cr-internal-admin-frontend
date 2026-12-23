import Boom from '@hapi/boom'

import {
  refreshAccessToken,
  requestAppAccessToken
} from '../admin-auth/entra.js'
import { authLog, providerErrorDetails } from '../admin-auth/auth-log.js'
import { usesAppToken } from './services.js'

const SESSION_KEY = 'backendTokens'
// Refresh a little early so a token never expires while a request is in flight
const EXPIRY_MARGIN_MS = 60 * 1000
const REAUTHENTICATE_ERRORS = new Set([
  'invalid_grant',
  'interaction_required',
  'login_required',
  'consent_required'
])

/** Raised when the staff tokens are missing or revoked: sign in again. */
export function sessionExpiredError() {
  const error = Boom.unauthorized('The staff access token is unavailable')
  error.data = { reauthenticate: true }
  return error
}

export const needsReauthentication = (error) =>
  error?.data?.reauthenticate === true

/**
 * Keeps the sign-in token set in the server-side session (never in the
 * cookie). Call after signIn, which resets the session.
 */
export function storeTokenSet(request, tokenSet) {
  if (!tokenSet?.accessToken) {
    return
  }
  request.yar.set(SESSION_KEY, {
    refreshToken: tokenSet.refreshToken ?? null,
    accessTokens: {
      [tokenSet.scope]: {
        accessToken: tokenSet.accessToken,
        expiresAt: tokenSet.expiresAt
      }
    }
  })
}

// The Admin app's own tokens are shared by every request, so they are cached
// in this process (never in a session) and fetched once per scope at a time
const appTokens = new Map()

export function clearAppAccessTokens() {
  appTokens.clear()
}

const isFresh = (token) =>
  Boolean(token) && token.expiresAt - EXPIRY_MARGIN_MS > Date.now()

async function getAppAccessToken(scope) {
  const cached = appTokens.get(scope)
  if (isFresh(cached?.token)) {
    return cached.token.accessToken
  }
  if (cached?.pending) {
    return cached.pending
  }

  const pending = requestAppAccessToken(scope)
    .then((token) => {
      appTokens.set(scope, { token })
      return token.accessToken
    })
    .catch((error) => {
      appTokens.delete(scope)
      authLog('warn', 'ACCESS-TOKEN', 'getAppAccessToken', 'FAILURE', {
        ...providerErrorDetails(error)
      })
      throw Boom.serverUnavailable('Unable to get the Admin app access token')
    })
  appTokens.set(scope, { pending })
  return pending
}

export async function getAccessToken(request, scope) {
  if (usesAppToken()) {
    return getAppAccessToken(scope)
  }

  const stored = request.yar.get(SESSION_KEY)
  const cached = stored?.accessTokens?.[scope]
  if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
    return cached.accessToken
  }

  if (!stored?.refreshToken) {
    throw sessionExpiredError()
  }

  let refreshed
  try {
    refreshed = await refreshAccessToken(stored.refreshToken, scope)
  } catch (error) {
    authLog('warn', 'ACCESS-TOKEN', 'getAccessToken', 'REFRESH-FAILURE', {
      ...providerErrorDetails(error)
    })
    throw REAUTHENTICATE_ERRORS.has(error?.error) ||
      error?.reason === 'missing_access_token'
      ? sessionExpiredError()
      : Boom.serverUnavailable('Unable to refresh the staff access token')
  }

  request.yar.set(SESSION_KEY, {
    refreshToken: refreshed.refreshToken ?? stored.refreshToken,
    accessTokens: {
      ...stored.accessTokens,
      [scope]: {
        accessToken: refreshed.accessToken,
        expiresAt: refreshed.expiresAt
      }
    }
  })
  return refreshed.accessToken
}
