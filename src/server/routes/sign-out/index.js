import { config } from '#/config/config.js'
import { createLogoutUrl } from '#/server/common/helpers/admin-auth/entra.js'
import {
  authLog,
  providerErrorDetails
} from '#/server/common/helpers/admin-auth/auth-log.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

const SIGNED_OUT_PATH = '/signed-out'
const SIGN_OUT = 'SIGN-OUT'
const SUCCESS = 'SUCCESS'

export const signOut = {
  plugin: {
    name: 'sign-out',
    register(server) {
      server.route([
        {
          method: 'POST',
          path: '/sign-out',
          async handler(request, h) {
            request.yar.reset()

            if (config.get('authentication.mode') === 'mock') {
              authLog(
                'info',
                SIGN_OUT,
                'signOut',
                SUCCESS,
                { mode: 'mock' },
                request.logger
              )
              return h.redirect(SIGNED_OUT_PATH).code(statusCodes.seeOther)
            }

            try {
              const url = await createLogoutUrl()
              authLog(
                'info',
                SIGN_OUT,
                'signOut',
                SUCCESS,
                { mode: 'workforce' },
                request.logger
              )
              return h.redirect(url.href).code(statusCodes.seeOther)
            } catch (error) {
              authLog(
                'error',
                SIGN_OUT,
                'signOut',
                'LOGOUT-URL-FAILURE',
                providerErrorDetails(error),
                request.logger
              )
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
