import { config } from '#/config/config.js'
import {
  authCallbackController,
  authStartController,
  signInController,
  signInPostController
} from './controller.js'
import { CALLBACK_PATH } from '#/server/common/helpers/admin-auth/entra.js'

export const signIn = {
  plugin: {
    name: 'sign-in',
    register(server) {
      const routes = [{ method: 'GET', path: '/sign-in', ...signInController }]
      if (config.get('authentication.mode') === 'mock') {
        routes.push({
          method: 'POST',
          path: '/sign-in',
          ...signInPostController
        })
      } else {
        routes.push(
          { method: 'GET', path: '/auth/start', ...authStartController },
          { method: 'GET', path: CALLBACK_PATH, ...authCallbackController }
        )
      }
      server.route(routes)
    }
  }
}
