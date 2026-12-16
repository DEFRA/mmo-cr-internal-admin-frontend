import { config } from '#/config/config.js'
import { createLogoutUrl } from '#/server/common/helpers/admin-auth/entra.js'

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
              return h.redirect('/signed-out').code(303)
            }

            try {
              const url = await createLogoutUrl()
              return h.redirect(url.href).code(303)
            } catch {
              request.logger.error(
                { event: 'entra_logout_url_failed' },
                'Microsoft Entra sign-out could not be started'
              )
              return h.redirect('/signed-out').code(303)
            }
          }
        },
        {
          method: 'GET',
          path: '/signed-out',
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
              .code(403)
          }
        }
      ])
    }
  }
}
