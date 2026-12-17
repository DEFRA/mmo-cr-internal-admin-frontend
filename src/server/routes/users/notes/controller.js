import { validateForm } from '#/server/common/helpers/forms/validation.js'
import { addNote } from '#/server/common/helpers/users/users-service.js'
import {
  commitStore,
  loadUser,
  profilePath
} from '#/server/common/helpers/users/user-request.js'
import { noteSchema } from '#/server/common/helpers/users/schemas.js'
import { logInfo } from '#/server/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'ACCOUNT-NOTE'
const LOG_ENTITY = 'ACCOUNT'

// An empty note is ignored, matching the prototype (validation is TBC)
export const notesPostController = {
  handler(request, h) {
    const { store, user, actor } = loadUser(request)
    const { values, errors } = validateForm(noteSchema, request.payload)

    if (!errors && values.note) {
      addNote(user, values.note, actor, values.correctionOf)
      commitStore(request, store)
      logInfo({
        journey: LOG_JOURNEY,
        entity: LOG_ENTITY,
        fn: 'notesPostController',
        message: 'NOTE-ADDED',
        data: { isCorrection: Boolean(values.correctionOf) },
        logger: request.logger
      })
    }

    return h.redirect(profilePath(user.id, '#notes'))
  }
}
