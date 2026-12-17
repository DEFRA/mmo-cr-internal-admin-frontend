import { logError, logWarn } from './logging/trace-log.js'
import { statusCodes } from '../constants/status-codes.js'
import { needsReauthentication } from './backend/access-tokens.js'

const LOG_JOURNEY = 'REQUEST-HANDLING'
const LOG_ENTITY = 'ERROR-PAGE'

function statusCodeMessage(statusCode) {
  switch (statusCode) {
    case statusCodes.notFound:
      return 'Page not found'
    case statusCodes.forbidden:
      return 'Forbidden'
    case statusCodes.unauthorized:
      return 'Unauthorized'
    case statusCodes.badRequest:
      return 'Bad Request'
    default:
      return 'Something went wrong'
  }
}

export function catchAll(request, h) {
  const { response } = request

  if (!('isBoom' in response)) {
    return h.continue
  }

  if (needsReauthentication(response)) {
    request.yar.reset()
    return h.redirect('/sign-in?expired=1')
  }

  const statusCode = response.output.statusCode
  const errorMessage = statusCodeMessage(statusCode)

  if (statusCode >= statusCodes.internalServerError) {
    logError({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'catchAll',
      message: 'FAILURE',
      error: response,
      data: { statusCode },
      logger: request.logger
    })
  } else {
    logWarn({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'catchAll',
      message: 'CLIENT-ERROR',
      data: { statusCode },
      logger: request.logger
    })
  }

  return h
    .view('error/index', {
      pageTitle: errorMessage,
      heading: statusCode,
      message: errorMessage
    })
    .code(statusCode)
}
