import Boom from '@hapi/boom'

import { refreshAccessToken } from '../admin-auth/entra.js'
import { authLog, providerErrorDetails } from '../admin-auth/auth-log.js'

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

export async function getAccessToken(request, scope) {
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
