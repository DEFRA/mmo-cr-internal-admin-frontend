import { validateForm } from '#/server/common/helpers/forms/validation.js'
import { saveStore } from '#/server/common/helpers/admin-store/admin-store.js'
import { noteSchema } from '#/server/common/helpers/users/schemas.js'
import { addVesselNote } from '#/server/common/helpers/vessels/vessels-service.js'
import {
  loadVessel,
  vesselPath
} from '#/server/common/helpers/vessels/vessel-request.js'
import { logInfo } from '#/server/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'VESSEL-NOTE'
const LOG_ENTITY = 'VESSEL'

// An empty note is ignored, as on the user profile (validation is TBC)
export const notesPostController = {
  async handler(request, h) {
    const { store, vessel, actor } = await loadVessel(request, {
      persist: true
    })
    const { values, errors } = validateForm(noteSchema, request.payload)

    if (!errors && values.note) {
      addVesselNote(vessel, values.note, actor, values.correctionOf)
      saveStore(request, store)
      logInfo({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'notesPostController',
        message: 'NOTE-ADDED',
        data: { isCorrection: Boolean(values.correctionOf) },
        logger: request.logger
      })
    }

    return h.redirect(vesselPath(vessel.id, '#notes'))
  }
}
