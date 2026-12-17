import { Readable } from 'node:stream'

import Boom from '@hapi/boom'
import { getTraceId } from '@defra/hapi-tracing'

import { config } from '#/config/config.js'
import { createLogger } from '../logging/logger.js'
import { getAccessToken } from './access-tokens.js'
import { BACKEND_SERVICES, backendService } from './services.js'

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

async function failure(serviceName, path, response) {
  const code = await errorCode(response)
  const { status } = response
  const level = status >= 500 || status === 401 ? 'error' : 'warn'
  createLogger()[level](
    `[BACKEND][${serviceName}][FAILURE][${JSON.stringify({ path, status, code })}]`
  )
  const error = toBoom(
    status,
    `${BACKEND_SERVICES[serviceName]} returned ${status}`
  )
  error.data = { status, code }
  return error
}

async function send(request, serviceName, path, { query, accept, timeoutMs }) {
  const service = backendService(serviceName)
  if (!service) {
    throw Boom.badImplementation(`${serviceName} is not configured`)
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
    const response = await fetch(buildUrl(service.url, path, query), {
      headers,
      signal: controller.signal
    })
    return { response, timer }
  } catch (error) {
    clearTimeout(timer)
    createLogger().error(
      `[BACKEND][${serviceName}][UNAVAILABLE][${JSON.stringify({ path, errorName: error?.name ?? null })}]`
    )
    throw Boom.serverUnavailable(
      `${BACKEND_SERVICES[serviceName]} is unavailable`
    )
  }
}

/** GET a JSON resource from a backend service as the signed-in staff user. */
export async function getJson(request, serviceName, path, query) {
  const { response, timer } = await send(request, serviceName, path, {
    query,
    accept: 'application/json',
    timeoutMs: config.get('backendServices.requestTimeoutMs')
  })
  try {
    if (!response.ok) {
      throw await failure(serviceName, path, response)
    }
    return await response.json()
  } catch (error) {
    if (Boom.isBoom(error)) {
      throw error
    }
    throw Boom.serverUnavailable(
      `${BACKEND_SERVICES[serviceName]} is unavailable`
    )
  } finally {
    clearTimeout(timer)
  }
}

/** GET a streamed download (e.g. CSV) from a backend service. */
export async function getStream(request, serviceName, path, query, accept) {
  const { response, timer } = await send(request, serviceName, path, {
    query,
    accept,
    timeoutMs: config.get('backendServices.exportTimeoutMs')
  })
  if (!response.ok || !response.body) {
    clearTimeout(timer)
    throw await failure(serviceName, path, response)
  }

  const stream = Readable.fromWeb(response.body)
  stream.once('close', () => clearTimeout(timer))
  return { stream, headers: response.headers }
}
