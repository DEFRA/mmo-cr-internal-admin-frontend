import { config } from '#/config/config.js'

export const BACKEND_SERVICES = Object.freeze({
  referenceData: 'Reference Data Service',
  catchRecording: 'Catch Recording Service'
})

const GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isGuid = (value) =>
  typeof value === 'string' && GUID_PATTERN.test(value)

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '')

/**
 * A backend service is used only with Entra (workforce) sign-in and when both
 * its URL and token scope are configured; otherwise the mock data is used.
 */
export function backendService(name) {
  if (config.get('authentication.mode') !== 'workforce') {
    return null
  }
  const settings = config.get(`backendServices.${name}`)
  const url = trimmed(settings.url)
  const scope = trimmed(settings.scope)
  return url && scope ? { name, url, scope } : null
}

export const isBackendEnabled = (name) => backendService(name) !== null

export const usesAppToken = () =>
  config.get('backendServices.tokenSource') === 'app'

/** Configured services that are called with the Admin app's own token. */
export const servicesUsingAppToken = () =>
  usesAppToken()
    ? Object.keys(BACKEND_SERVICES).filter((name) => isBackendEnabled(name))
    : []

// Entra issues an access token for one resource per request, so sign-in asks
// for the first configured scope; other scopes use the refresh token. With the
// app token, sign-in asks for no API scope.
export function signInApiScope() {
  if (usesAppToken()) {
    return null
  }
  return (
    Object.keys(BACKEND_SERVICES)
      .map((name) => backendService(name)?.scope)
      .find(Boolean) ?? null
  )
}

/** Services with a URL but no scope (they fall back to mock data). */
export function servicesMissingScope() {
  return Object.keys(BACKEND_SERVICES).filter((name) => {
    const settings = config.get(`backendServices.${name}`)
    return Boolean(trimmed(settings.url)) && !trimmed(settings.scope)
  })
}
