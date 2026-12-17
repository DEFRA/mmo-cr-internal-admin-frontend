import { Readable } from 'node:stream'

import Boom from '@hapi/boom'
import { getTraceId } from '@defra/hapi-tracing'

import { config } from '#/config/config.js'
import { logDebug, logError, logWarn } from '../logging/trace-log.js'
import { getAccessToken } from './access-tokens.js'
import { BACKEND_SERVICES, backendService } from './services.js'

const LOG_JOURNEY = 'BACKEND-API'
const LOG_ENTITIES = {
  referenceData: 'REFERENCE-DATA',
  catchRecording: 'CATCH-RECORDING'
}
const METHOD = 'GET'

export function buildUrl(baseUrl, path, query = {}) {
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}${path}`)
  for (const [key, value] of Object.entries(query)) {
    for (const item of [].concat(value ?? [])) {
      if (item !== '' && item !== null && item !== undefined) {
        url.searchParams.append(key, String(item))
      }
    }
  }
  return url
}

// Logs the route template only: never the URL, query string, ids or bodies (ADR 0003)
function logCall(level, request, call, message, details = {}) {
  const entry = {
    journey: LOG_JOURNEY,
    entity: LOG_ENTITIES[call.serviceName],
    fn: call.fn,
    message,
    data: {
      method: METHOD,
      route: call.route,
      durationMs: Date.now() - call.startedAt,
      ...details
    },
    logger: request?.logger
  }
  const log = { debug: logDebug, warn: logWarn, error: logError }[level]
  log(entry)
}

async function errorCode(response) {
  try {
    const body = await response.json()
    // Reference Data Service: { error: { code } }; Catch Recording: { code }
    return body?.error?.code ?? body?.code ?? null
  } catch {
    return null
  }
}

function toBoom(status, message) {
  switch (status) {
    case 400:
      return Boom.badRequest(message)
    case 403:
      return Boom.forbidden(message)
    case 404:
      return Boom.notFound(message)
    case 409:
      return Boom.conflict(message)
    case 422:
      return Boom.badData(message)
    case 503:
      return Boom.serverUnavailable(message)
    default:
      // 401 means the service rejected a current staff token (configuration)
      return Boom.badGateway(message)
  }
}

async function failure(request, call, response) {
  const code = await errorCode(response)
  const { status } = response
  const isServerSide = status >= 500 || status === 401
  logCall(isServerSide ? 'error' : 'warn', request, call, 'FAILURE', {
    status,
    code
  })
  const error = toBoom(
    status,
    `${BACKEND_SERVICES[call.serviceName]} returned ${status}`
  )
  error.data = { status, code }
  return error
}

function unavailable(request, call, error) {
  logCall('error', request, call, 'UNAVAILABLE', {
    errorType: error?.name ?? null
  })
  return Boom.serverUnavailable(
    `${BACKEND_SERVICES[call.serviceName]} is unavailable`
  )
}

async function send(request, call, { query, accept, timeoutMs }) {
  const service = backendService(call.serviceName)
  if (!service) {
    throw Boom.badImplementation(`${call.serviceName} is not configured`)
  }

  const accessToken = await getAccessToken(request, service.scope)
  const headers = { accept, authorization: `Bearer ${accessToken}` }
  const traceId = getTraceId()
  if (traceId) {
    headers[config.get('tracing.header')] = traceId
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(buildUrl(service.url, call.path, query), {
      headers,
      signal: controller.signal
    })
    return { response, timer }
  } catch (error) {
    clearTimeout(timer)
    throw unavailable(request, call, error)
  }
}

/**
 * GET a JSON resource from a backend service as the signed-in staff user.
 * `route` is the path template that is logged (defaults to `path`).
 */
export async function getJson(request, serviceName, path, query, route) {
  const call = {
    serviceName,
    path,
    route: route ?? path,
    fn: 'getJson',
    startedAt: Date.now()
  }
  const { response, timer } = await send(request, call, {
    query,
    accept: 'application/json',
    timeoutMs: config.get('backendServices.requestTimeoutMs')
  })
  try {
    if (!response.ok) {
      throw await failure(request, call, response)
    }
    const body = await response.json()
    logCall('debug', request, call, 'SUCCESS', { status: response.status })
    return body
  } catch (error) {
    if (Boom.isBoom(error)) {
      throw error
    }
    throw unavailable(request, call, error)
  } finally {
    clearTimeout(timer)
  }
}

/** GET a streamed download (e.g. CSV) from a backend service. */
export async function getStream(request, serviceName, path, query, accept) {
  const call = {
    serviceName,
    path,
    route: path,
    fn: 'getStream',
    startedAt: Date.now()
  }
  const { response, timer } = await send(request, call, {
    query,
    accept,
    timeoutMs: config.get('backendServices.exportTimeoutMs')
  })
  if (!response.ok || !response.body) {
    clearTimeout(timer)
    throw await failure(request, call, response)
  }

  logCall('debug', request, call, 'SUCCESS', { status: response.status })
  const stream = Readable.fromWeb(response.body)
  stream.once('close', () => clearTimeout(timer))
  return { stream, headers: response.headers }
}
