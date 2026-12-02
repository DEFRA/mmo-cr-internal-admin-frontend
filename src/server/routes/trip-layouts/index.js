import { archiveController } from './controller.js'

export const tripLayouts = {
  plugin: {
    name: 'trip-layouts',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/trip-layouts/archive',
          ...archiveController
        }
      ])
    }
  }
}
