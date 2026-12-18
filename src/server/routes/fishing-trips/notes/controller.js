import { validateForm } from '#/server/common/helpers/forms/validation.js'
import { saveStore } from '#/server/common/helpers/admin-store/admin-store.js'
import { noteSchema } from '#/server/common/helpers/users/schemas.js'
import { addTripNote } from '#/server/common/helpers/trips/trips-service.js'
import {
  loadTrip,
  tripPath
} from '#/server/common/helpers/trips/trip-request.js'
import { getAdminUser } from '#/server/common/helpers/admin-auth/admin-user.js'
import { logInfo, logWarn } from '#/server/common/helpers/logging/trace-log.js'
import { flashError } from '#/server/common/helpers/banner.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  addTripNoteApi,
  tripNotesApi,
  useCatchRecordingApi
} from '#/server/common/helpers/catch-records/catch-records-api.js'
import {
  NOTE_MAX_LENGTH,
  canCorrect,
  noteText
} from '#/server/common/helpers/catch-records/catch-record-mappers.js'

const LOG_JOURNEY = 'CATCH-RECORD-NOTE'
const LOG_ENTITY = 'FISHING-TRIP'
const NOTE_TOO_LONG = `Enter a note of ${NOTE_MAX_LENGTH.toLocaleString('en-GB')} characters or fewer`
const NOTE_REFUSED = 'The note could not be saved. Check it and try again'
const NOT_CORRECTABLE =
  'You can only correct your own notes, and not a correction'

function log(request, entry) {
  ;(entry.message === 'NOTE-ADDED' ? logInfo : logWarn)({
    journey: LOG_JOURNEY,
    reference: request.params.tripId,
    entity: LOG_ENTITY,
    fn: 'notesPostController',
    logger: request.logger,
    ...entry
  })
}

/**
 * Checks a note before it is sent: a correction must be to the author's own
 * note that is not itself a correction (as for session notes), and the stored
 * text, including the correction prefix, must fit the service's limit.
 */
async function noteProblem(request, tripId, values) {
  if (noteText(values.note, values.correctionOf).length > NOTE_MAX_LENGTH) {
    return NOTE_TOO_LONG
  }
  if (!values.correctionOf) {
    return null
  }
  const notes = await tripNotesApi(request, tripId)
  const original = notes.find((note) => note.number === values.correctionOf)
  return canCorrect(original, getAdminUser(request)?.name)
    ? null
    : NOT_CORRECTABLE
}

const isRefusal = (error) =>
  [statusCodes.badRequest, statusCodes.unprocessableEntity].includes(
    error?.output?.statusCode
  )

async function addApiNote(request, h, values) {
  const { tripId } = request.params
  const backToNotes = h.redirect(tripPath(tripId, '#notes'))
  const problem = await noteProblem(request, tripId, values)
  if (problem) {
    flashError(request, problem)
    log(request, { message: 'NOTE-REFUSED' })
    return backToNotes
  }

  try {
    await addTripNoteApi(request, tripId, values.note, values.correctionOf)
  } catch (error) {
    if (!isRefusal(error)) {
      throw error
    }
    flashError(request, NOTE_REFUSED)
    log(request, {
      message: 'NOTE-REFUSED',
      data: { code: error.data?.code ?? null }
    })
    return backToNotes
  }
  log(request, {
    message: 'NOTE-ADDED',
    data: { isCorrection: Boolean(values.correctionOf) }
  })
  return backToNotes
}

// An empty note is ignored, as on the user and vessel profiles (validation is TBC)
export const notesPostController = {
  async handler(request, h) {
    const { tripId } = request.params
    const { values, errors } = validateForm(noteSchema, request.payload)
    const hasNote = !errors && Boolean(values.note)

    if (useCatchRecordingApi()) {
      return hasNote
        ? addApiNote(request, h, values)
        : h.redirect(tripPath(tripId, '#notes'))
    }

    const { store, trip, actor } = loadTrip(request)
    if (hasNote) {
      addTripNote(trip, values.note, actor, values.correctionOf)
      saveStore(request, store)
      log(request, {
        message: 'NOTE-ADDED',
        data: { isCorrection: Boolean(values.correctionOf) }
      })
    }

    return h.redirect(tripPath(trip.tripId, '#notes'))
  }
}
