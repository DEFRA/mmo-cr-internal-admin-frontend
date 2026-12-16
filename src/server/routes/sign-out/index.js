import { config } from '#/config/config.js'
import { createLogoutUrl } from '#/server/common/helpers/admin-auth/entra.js'
import { getAdminUser } from '#/server/common/helpers/admin-auth/admin-user.js'
import {
  authLog,
  providerErrorDetails
} from '#/server/common/helpers/admin-auth/auth-log.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

const SIGNED_OUT_PATH = '/signed-out'

export const signOut = {
  plugin: {
    name: 'sign-out',
    register(server) {
      server.route([
        {
          method: 'POST',
          path: '/sign-out',
          async handler(request, h) {
            const userId = getAdminUser(request)?.userId ?? null
            request.yar.reset()

            if (config.get('authentication.mode') === 'mock') {
              authLog('info', ['SIGN-OUT', 'SUCCESS'], { mode: 'mock', userId })
              return h.redirect(SIGNED_OUT_PATH).code(statusCodes.seeOther)
            }

            try {
              const url = await createLogoutUrl()
              authLog('info', ['SIGN-OUT', 'SUCCESS'], {
                mode: 'workforce',
                userId
              })
              return h.redirect(url.href).code(statusCodes.seeOther)
            } catch (error) {
              authLog('error', ['SIGN-OUT', 'LOGOUT-URL', 'FAILURE'], {
                userId,
                ...providerErrorDetails(error)
              })
              return h.redirect(SIGNED_OUT_PATH).code(statusCodes.seeOther)
            }
          }
        },
        {
          method: 'GET',
          path: SIGNED_OUT_PATH,
          handler(_request, h) {
            return h.view('sign-out/index', {
              pageTitle: 'You have signed out'
            })
          }
        },
        {
          method: 'GET',
          path: '/access-denied',
          handler(_request, h) {
            return h
              .view('error/index', {
                pageTitle: 'You do not have permission to access this page',
                heading: 'Access denied',
                message:
                  'Your account does not have permission to access this page. Contact your service administrator if you think you need access.'
              })
              .code(statusCodes.forbidden)
          }
        }
      ])
    }
  }
}
