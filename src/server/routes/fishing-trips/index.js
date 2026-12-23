import Joi from 'joi'

import { exportController, listController } from './list/controller.js'
import { profileController } from './profile/controller.js'
import { versionsController } from './versions/controller.js'
import { notesPostController } from './notes/controller.js'
import { pdfController } from './pdf/controller.js'

// Mock trip IDs, or Catch Record references such as GBR-PH1234-171226-114857
const tripParams = Joi.object({
  tripId: Joi.string()
    .pattern(/^[A-Za-z0-9-]+$/)
    .max(64)
    .required()
})

const withTrip = (method, path, controller) => ({
  method,
  path,
  ...controller,
  options: {
    ...controller.options,
    validate: { ...controller.options?.validate, params: tripParams }
  }
})

export const fishingTrips = {
  plugin: {
    name: 'fishing-trips',
    register(server) {
      server.route([
        { method: 'GET', path: '/fishing-trips', ...listController },
        {
          method: 'GET',
          path: '/fishing-trips/export',
          ...exportController
        },
        withTrip('GET', '/fishing-trips/{tripId}', profileController),
        withTrip('GET', '/fishing-trips/{tripId}/versions', versionsController),
        withTrip('POST', '/fishing-trips/{tripId}/notes', notesPostController),
        withTrip('GET', '/fishing-trips/{tripId}/pdf', pdfController)
      ])
    }
  }
}
