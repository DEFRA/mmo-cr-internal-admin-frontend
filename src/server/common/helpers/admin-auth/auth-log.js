import { createLogger } from '#/server/common/helpers/logging/logger.js'
import {
  formatLogMessage,
  logInfo,
  logWarn
} from '#/server/common/helpers/logging/trace-log.js'

const SAFE_TEXT = /^[\w.:-]{1,64}$/
const AADSTS_CODE = /AADSTS\d+/

export const safeText = (value) =>
  typeof value === 'string' && SAFE_TEXT.test(value) ? value : null

const AUTH_JOURNEY = 'AUTH'

// Failures carry reason codes only, never the provider error object or message.
function logFailure(entry) {
  try {
    const logger = entry.logger ?? createLogger()
    logger.error(formatLogMessage(entry))
  } catch {
    // logging must never throw
  }
}

const LEVELS = { info: logInfo, warn: logWarn, error: logFailure }

/**
 * Writes an authentication log in the service log format, for example
 * `[AUTH][SIGN-IN][authCallback][FAILURE][{"reason":"..."}]`.
 *
 * Uses the application logger by default, because the sign-in routes are
 * excluded from request logging (their URLs carry one-time authorization
 * codes) and hapi-pino gives them a logger that discards output.
 * Only outcomes and reason codes are logged. Never pass codes, tokens, state,
 * nonce, claims, user ids, secrets, passwords, cookies or email addresses.
 */
export function authLog(level, entity, fn, message, details, logger) {
  const present = Object.fromEntries(
    Object.entries(details ?? {}).filter(([, value]) => value != null)
  )
  const data = Object.keys(present).length > 0 ? present : undefined
  ;(LEVELS[level] ?? logInfo)({
    journey: AUTH_JOURNEY,
    entity,
    fn,
    message,
    data,
    logger
  })
}

export function aadstsCode(value) {
  return typeof value === 'string'
    ? (AADSTS_CODE.exec(value)?.[0] ?? null)
    : null
}

/** Identifiers from an openid-client / Entra error that are safe to log. */
export function providerErrorDetails(error) {
  return {
    errorType: safeText(error?.name),
    errorCode: safeText(error?.code),
    reason: safeText(error?.reason),
    oauthError: safeText(error?.error),
    status: Number.isInteger(error?.status) ? error.status : null,
    aadstsCode: aadstsCode(error?.error_description),
    causeType: safeText(error?.cause?.name),
    causeCode: safeText(error?.cause?.code)
  }
}

export function durationSince(startedAt) {
  return Date.now() - startedAt
}
