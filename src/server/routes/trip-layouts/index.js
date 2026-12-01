import {
  archiveController,
  optionOneController,
  optionOneTwoController
} from './controller.js'

export const tripLayouts = {
  plugin: {
    name: 'trip-layouts',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/trip-layouts/archive',
          ...archiveController
        },
        {
          method: 'GET',
          path: '/trip-layouts/option-1',
          ...optionOneController
        },
        {
          method: 'GET',
          path: '/trip-layouts/option-1-2',
          ...optionOneTwoController
        }
      ])
    }
  }
}
