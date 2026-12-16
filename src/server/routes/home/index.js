import { homeController, clearDataController } from './controller.js'
import { config } from '#/config/config.js'

export const home = {
  plugin: {
    name: 'home',
    register(server) {
      const routes = [{ method: 'GET', path: '/', ...homeController }]
      if (config.get('authentication.mode') === 'mock') {
        routes.push({
          method: 'GET',
          path: '/clear-data',
          ...clearDataController
        })
      }
      server.route(routes)
    }
  }
}
