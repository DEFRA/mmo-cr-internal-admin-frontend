import { config } from '#/config/config.js'
import { createLogoutUrl } from '#/server/common/helpers/admin-auth/entra.js'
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
            request.yar.reset()

            if (config.get('authentication.mode') === 'mock') {
              return h.redirect(SIGNED_OUT_PATH).code(statusCodes.seeOther)
            }

            try {
              const url = await createLogoutUrl()
              return h.redirect(url.href).code(statusCodes.seeOther)
            } catch {
              request.logger.error(
                { event: 'entra_logout_url_failed' },
                'Microsoft Entra sign-out could not be started'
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
