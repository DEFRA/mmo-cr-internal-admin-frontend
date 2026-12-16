import { createLogger } from '#/server/common/helpers/logging/logger.js'

const SAFE_TEXT = /^[\w.:-]{1,64}$/
const AADSTS_CODE = /AADSTS\d+/

export const safeText = (value) =>
  typeof value === 'string' && SAFE_TEXT.test(value) ? value : null

/**
 * Writes an authentication log in the service log format, for example
 * `[AUTH][SIGN-IN][CALLBACK][FAILURE][{"reason":"..."}]`.
 *
 * Uses the application logger rather than `request.logger`, because the
 * sign-in routes are excluded from request logging (their URLs carry one-time
 * authorization codes) and hapi-pino gives them a logger that discards output.
 * Never pass codes, tokens, secrets, passwords, cookies or email addresses.
 */
export function authLog(level, segments, details = {}) {
  const tags = ['AUTH', ...segments].map((segment) => `[${segment}]`).join('')
  const present = Object.fromEntries(
    Object.entries(details).filter(([, value]) => value != null)
  )
  const hasDetails = Object.keys(present).length > 0
  createLogger()[level](
    hasDetails ? `${tags}[${JSON.stringify(present)}]` : tags
  )
}

export function aadstsCode(value) {
  return typeof value === 'string'
    ? (AADSTS_CODE.exec(value)?.[0] ?? null)
    : null
}

/** Identifiers from an openid-client / Entra error that are safe to log. */
export function providerErrorDetails(error) {
  return {
    errorName: safeText(error?.name),
    errorCode: safeText(error?.code),
    reason: safeText(error?.reason),
    oauthError: safeText(error?.error),
    status: Number.isInteger(error?.status) ? error.status : null,
    aadstsCode: aadstsCode(error?.error_description),
    causeName: safeText(error?.cause?.name),
    causeCode: safeText(error?.cause?.code)
  }
}

export function durationSince(startedAt) {
  return Date.now() - startedAt
}
