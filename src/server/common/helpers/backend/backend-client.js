import { Readable } from 'node:stream'

import Boom from '@hapi/boom'
import { getTraceId } from '@defra/hapi-tracing'

import { config } from '#/config/config.js'
import { statusCodes } from '../../constants/status-codes.js'
import { logDebug, logError, logWarn } from '../logging/trace-log.js'
import { getAccessToken } from './access-tokens.js'
import { BACKEND_SERVICES, backendService } from './services.js'

const LOG_JOURNEY = 'BACKEND-API'
const LOG_ENTITIES = {
  referenceData: 'REFERENCE-DATA',
  catchRecording: 'CATCH-RECORDING'
}

// Service errors the Admin pages show as the matching status; anything else,
// including 401 (a current staff token was rejected: configuration), is a 502
const BOOM_BY_STATUS = new Map([
  [statusCodes.badRequest, Boom.badRequest],
  [statusCodes.forbidden, Boom.forbidden],
  [statusCodes.notFound, Boom.notFound],
  [statusCodes.conflict, Boom.conflict],
  [statusCodes.unprocessableEntity, Boom.badData],
  [statusCodes.serviceUnavailable, Boom.serverUnavailable]
])

function withoutTrailingSlashes(value) {
  let end = value.length
  while (end > 0 && value[end - 1] === '/') {
    end -= 1
  }
  return value.slice(0, end)
}

export function buildUrl(baseUrl, path, query = {}) {
  const url = new URL(`${withoutTrailingSlashes(baseUrl)}${path}`)
  for (const [key, value] of Object.entries(query)) {
    for (const item of [value].flat()) {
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
      method: call.method,
      route: call.route,
      durationMs: Date.now() - call.startedAt,
      ...details
    },
    logger: request?.logger
  }
  const log = { debug: logDebug, warn: logWarn, error: logError }[level]
  log(entry)
}

// Reference Data Service errors are { error: { code } }; Catch Recording
// Service errors are { code, details } (details[0].limit on EXPORT_TOO_LARGE)
async function errorBody(response) {
  try {
    const body = await response.json()
    return {
      code: body?.error?.code ?? body?.code ?? null,
      limit: body?.details?.[0]?.limit ?? null
    }
  } catch {
    return { code: null, limit: null }
  }
}

function toBoom(status, message) {
  const create = BOOM_BY_STATUS.get(status) ?? Boom.badGateway
  return create(message)
}

async function failure(request, call, response) {
  const { code, limit } = await errorBody(response)
  const { status } = response
  const isServerSide =
    status >= statusCodes.internalServerError ||
    status === statusCodes.unauthorized
  logCall(isServerSide ? 'error' : 'warn', request, call, 'FAILURE', {
    status,
    code
  })
  const error = toBoom(
    status,
    `${BACKEND_SERVICES[call.serviceName]} returned ${status}`
  )
  error.data = { status, code, limit }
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

async function send(
  request,
  call,
  { query, accept, timeoutMs, body, headers: extraHeaders = {} }
) {
  const service = backendService(call.serviceName)
  if (!service) {
    throw Boom.badImplementation(`${call.serviceName} is not configured`)
  }

  const accessToken = await getAccessToken(request, service.scope)
  const headers = {
    ...extraHeaders,
    accept,
    authorization: `Bearer ${accessToken}`
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
  }
  const traceId = getTraceId()
  if (traceId) {
    headers[config.get('tracing.header')] = traceId
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(buildUrl(service.url, call.path, query), {
      method: call.method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    })
    return { response, timer }
  } catch (error) {
    clearTimeout(timer)
    throw unavailable(request, call, error)
  }
}

const newCall = (serviceName, method, path, route, fn) => ({
  serviceName,
  method,
  path,
  route: route ?? path,
  fn,
  startedAt: Date.now()
})

async function requestJson(request, call, options) {
  const { response, timer } = await send(request, call, {
    ...options,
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

/**
 * GET a JSON resource from a backend service as the signed-in staff user.
 * `route` is the path template that is logged (defaults to `path`).
 */
export function getJson(request, serviceName, path, query, route) {
  return requestJson(
    request,
    newCall(serviceName, 'GET', path, route, 'getJson'),
    { query }
  )
}

/** POST a JSON body to a backend service; `headers` adds e.g. Idempotency-Key. */
export function postJson(
  request,
  serviceName,
  path,
  body,
  { route, headers } = {}
) {
  return requestJson(
    request,
    newCall(serviceName, 'POST', path, route, 'postJson'),
    { body, headers }
  )
}

/** GET a streamed download (e.g. CSV) from a backend service. */
export async function getStream(
  request,
  serviceName,
  path,
  query,
  accept,
  route
) {
  const call = newCall(serviceName, 'GET', path, route, 'getStream')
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
