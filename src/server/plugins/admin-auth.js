import {
  getAdminUser,
  hasValidAdminSession
} from '#/server/common/helpers/admin-auth/admin-user.js'
import {
  permissionsFor,
  requiredPermission
} from '#/server/common/helpers/admin-auth/permissions.js'
import { rememberSearch } from '#/server/common/helpers/search-state.js'
import { isSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'

const PUBLIC_PATHS = [
  '/sign-in',
  '/auth/start',
  '/auth/openid/return',
  '/sign-out',
  '/signed-out',
  '/access-denied',
  '/health',
  '/cookies',
  '/favicon.ico'
]
const PUBLIC_PREFIXES = ['/public/', '/cookies/']

export function isPublicPath(path) {
  return (
    PUBLIC_PATHS.includes(path) ||
    PUBLIC_PREFIXES.some((prefix) => path.startsWith(prefix))
  )
}

export const adminAuth = {
  plugin: {
    name: 'admin-auth',
    register(server) {
      server.ext('onPreHandler', (request, h) => {
        if (isPublicPath(request.path)) {
          return h.continue
        }

        const user = getAdminUser(request)
        if (!hasValidAdminSession(request)) {
          if (user) {
            request.yar.reset()
            return h.redirect('/sign-in?expired=1').takeover()
          }

          const returnTo = `${request.url.pathname}${request.url.search}`
          if (isSafeRedirect(returnTo)) {
            request.yar.set('authReturnTo', returnTo)
          }
          return h.redirect('/sign-in').takeover()
        }

        const permissions = permissionsFor(user)
        if (!permissions.hasRole) {
          request.yar.reset()
          return h.redirect('/sign-in').takeover()
        }

        const permission = requiredPermission(request.path)
        if (permission && !permissions[permission]) {
          request.logger.warn(
            { path: request.path, permission },
            'Admin access denied by role policy'
          )
          return h.redirect('/access-denied').takeover()
        }

        rememberSearch(request)
        return h.continue
      })
    }
  }
}
