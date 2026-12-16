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

const VIEW = 'sign-in/index'
const isMockMode = () => config.get('authentication.mode') === 'mock'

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

    return h
      .view(VIEW, {
        pageTitle: 'Sign in',
        mockMode: isMockMode(),
        expired: request.query.expired === '1',
        failed: request.query.error === '1'
      })
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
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
    return h.redirect('/')
  }
}

export const authStartController = {
  async handler(request, h) {
    try {
      const url = await createAuthorizationUrl(request)
      return h
        .redirect(url.href)
        .header('Cache-Control', 'no-store')
        .header('Referrer-Policy', 'no-referrer')
    } catch {
      request.logger.error(
        { event: 'entra_authorization_start_failed' },
        'Unable to start Microsoft Entra sign-in'
      )
      return h
        .view(VIEW, {
          pageTitle: 'Sign in',
          mockMode: false,
          failed: true
        })
        .code(503)
        .header('Cache-Control', 'no-store')
        .header('Referrer-Policy', 'no-referrer')
    }
  }
}

export const authCallbackController = {
  async handler(request, h) {
    try {
      const { account, returnTo } = await completeAuthorization(request)
      if (account.ignoredRoleValues?.length) {
        request.logger.warn(
          {
            event: 'entra_roles_ignored',
            roleValues: account.ignoredRoleValues
          },
          'Ignored Entra app roles that do not match an Admin role'
        )
      }
      signIn(request, account)
      return h
        .redirect(isSafeRedirect(returnTo) ? returnTo : '/')
        .code(303)
        .header('Cache-Control', 'no-store')
        .header('Referrer-Policy', 'no-referrer')
    } catch (error) {
      const reason =
        error instanceof EntraAuthenticationError
          ? error.reason
          : 'provider_or_protocol_error'

      if (
        reason === 'missing_or_ambiguous_role' ||
        reason === 'unrecognised_role'
      ) {
        request.logger.warn(
          {
            event: 'entra_user_not_authorised',
            reason,
            roleValues: error.roleValues ?? []
          },
          'Authenticated user has no recognised Admin role'
        )
        return h
          .redirect('/access-denied')
          .code(303)
          .header('Cache-Control', 'no-store')
          .header('Referrer-Policy', 'no-referrer')
      }

      request.logger.error(
        { event: 'entra_callback_failed', reason },
        'Microsoft Entra sign-in could not be completed'
      )
      return h
        .redirect('/sign-in?error=1')
        .code(303)
        .header('Cache-Control', 'no-store')
        .header('Referrer-Policy', 'no-referrer')
    }
  }
}
