const BANNER_KEY = 'successBanner'

/**
 * One-off success banner shown on the next page view (post/redirect/get).
 */
export function flashBanner(request, banner) {
  request.yar.flash(BANNER_KEY, banner, true)
}

export function takeBanner(request) {
  const banner = request.yar.flash(BANNER_KEY)
  const value = Array.isArray(banner) ? banner[0] : banner
  return value && Object.keys(value).length ? value : null
}

const ERROR_KEY = 'listError'

/** One-off error message shown on the next page view (e.g. a refused export). */
export function flashError(request, message) {
  request.yar.flash(ERROR_KEY, message, true)
}

export function takeError(request) {
  const message = request.yar.flash(ERROR_KEY)
  const value = Array.isArray(message) ? message[0] : message
  return typeof value === 'string' && value ? value : null
}
