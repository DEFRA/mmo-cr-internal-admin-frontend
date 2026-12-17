import { validateForm } from '#/server/common/helpers/forms/validation.js'
import { saveStore } from '#/server/common/helpers/admin-store/admin-store.js'
import { noteSchema } from '#/server/common/helpers/users/schemas.js'
import { addTripNote } from '#/server/common/helpers/trips/trips-service.js'
import {
  loadTrip,
  tripPath
} from '#/server/common/helpers/trips/trip-request.js'
import { logInfo } from '#/server/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'CATCH-RECORD-NOTE'
const LOG_ENTITY = 'FISHING-TRIP'

// An empty note is ignored, as on the user and vessel profiles (validation is TBC)
export const notesPostController = {
  handler(request, h) {
    const { store, trip, actor } = loadTrip(request)
    const { values, errors } = validateForm(noteSchema, request.payload)

    if (!errors && values.note) {
      addTripNote(trip, values.note, actor, values.correctionOf)
      saveStore(request, store)
      logInfo({
        journey: LOG_JOURNEY,
        reference: trip.tripId,
        entity: LOG_ENTITY,
        fn: 'notesPostController',
        message: 'NOTE-ADDED',
        data: { isCorrection: Boolean(values.correctionOf) },
        logger: request.logger
      })
    }

    return h.redirect(tripPath(trip.tripId, '#notes'))
  }
}
