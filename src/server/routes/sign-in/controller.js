import Joi from 'joi'
import { config } from '#/config/config.js'

import { validateForm } from '#/server/common/helpers/forms/validation.js'
import {
  hasValidAdminSession,
  signIn
} from '#/server/common/helpers/admin-auth/admin-user.js'
import {
  completeAuthorization,
  createAuthorizationUrl,
  EntraAuthenticationError
} from '#/server/common/helpers/admin-auth/entra.js'
import { isSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'
import { storeTokenSet } from '#/server/common/helpers/backend/access-tokens.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  aadstsCode,
  authLog,
  durationSince,
  providerErrorDetails,
  safeText
} from '#/server/common/helpers/admin-auth/auth-log.js'

const VIEW = 'sign-in/index'
const SIGN_IN = 'SIGN-IN'
const FAILURE = 'FAILURE'
const ROLE_FAILURES = new Set([
  'missing_or_ambiguous_role',
  'unrecognised_role'
])
const isMockMode = () => config.get('authentication.mode') === 'mock'

// Sign-in responses can carry one-time authorization codes in their URLs, so
// they must not be cached or leaked through the Referer header.
function noStore(response) {
  return response
    .header('Cache-Control', 'no-store')
    .header('Referrer-Policy', 'no-referrer')
}

function seeOther(h, location) {
  return noStore(h.redirect(location).code(statusCodes.seeOther))
}

function logIgnoredRoles(roleValues) {
  if (roleValues?.length) {
    authLog('warn', SIGN_IN, 'logIgnoredRoles', 'ROLES-IGNORED', {
      ignoredRoleCount: roleValues.length
    })
  }
}

// Logs what Entra sent back without the authorization code or state values.
function logCallbackReceived(query = {}) {
  const oauthError = safeText(query.error)
  authLog(
    query.error ? 'warn' : 'info',
    SIGN_IN,
    'logCallbackReceived',
    'CALLBACK-RECEIVED',
    {
      hasCode: Boolean(query.code),
      hasState: Boolean(query.state),
      oauthError,
      aadstsCode: aadstsCode(query.error_description)
    }
  )
}

const required = (message) =>
  Joi.string()
    .trim()
    .required()
    .messages({ 'any.required': message, 'string.empty': message })

const signInSchema = Joi.object({
  email: required('Enter your email address'),
  password: required('Enter your password')
})

export const signInController = {
  handler(request, h) {
    if (hasValidAdminSession(request)) {
      return h.redirect('/')
    }

    return noStore(
      h.view(VIEW, {
        pageTitle: 'Sign in',
        mockMode: isMockMode(),
        expired: request.query.expired === '1',
        failed: request.query.error === '1'
      })
    )
  }
}

export const signInPostController = {
  handler(request, h) {
    const { values, errors } = validateForm(signInSchema, request.payload, [
      'email',
      'password'
    ])

    if (errors) {
      return h.view(VIEW, {
        pageTitle: 'Sign in',
        mockMode: true,
        values: { email: values.email },
        ...errors
      })
    }

    signIn(request)
    authLog(
      'info',
      SIGN_IN,
      'signInPost',
      'MOCK-SUCCESS',
      undefined,
      request.logger
    )
    return h.redirect('/')
  }
}

export const authStartController = {
  async handler(request, h) {
    const startedAt = Date.now()
    try {
      const url = await createAuthorizationUrl(request)
      authLog('info', SIGN_IN, 'authStart', 'REDIRECT', {
        durationMs: durationSince(startedAt)
      })
      return noStore(h.redirect(url.href))
    } catch (error) {
      authLog('error', SIGN_IN, 'authStart', FAILURE, {
        ...providerErrorDetails(error),
        durationMs: durationSince(startedAt)
      })
      return noStore(
        h
          .view(VIEW, { pageTitle: 'Sign in', mockMode: false, failed: true })
          .code(statusCodes.serviceUnavailable)
      )
    }
  }
}

export const authCallbackController = {
  async handler(request, h) {
    const startedAt = Date.now()
    logCallbackReceived(request.query)
    try {
      const { account, returnTo, tokenSet } =
        await completeAuthorization(request)
      logIgnoredRoles(account.ignoredRoleValues)
      signIn(request, account)
      storeTokenSet(request, tokenSet)
      authLog('info', SIGN_IN, 'authCallback', 'SUCCESS', {
        roleKeys: account.roleKeys ?? [account.roleKey],
        apiAccess: Boolean(tokenSet),
        durationMs: durationSince(startedAt)
      })
      return seeOther(h, isSafeRedirect(returnTo) ? returnTo : '/')
    } catch (error) {
      const reason =
        error instanceof EntraAuthenticationError
          ? error.reason
          : 'provider_or_protocol_error'

      if (ROLE_FAILURES.has(reason)) {
        authLog('warn', SIGN_IN, 'authCallback', 'ROLES-DENIED', {
          reason,
          roleCount: error.roleValues?.length ?? 0,
          durationMs: durationSince(startedAt)
        })
        return seeOther(h, '/access-denied')
      }

      authLog('error', SIGN_IN, 'authCallback', FAILURE, {
        ...providerErrorDetails(error),
        reason,
        failedChecks: error.failedChecks,
        durationMs: durationSince(startedAt)
      })
      return seeOther(h, '/sign-in?error=1')
    }
  }
}
