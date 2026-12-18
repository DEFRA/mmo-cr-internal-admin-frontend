import Boom from '@hapi/boom'
import Joi from 'joi'

import { tripPath } from '#/server/common/helpers/trips/trip-request.js'
import { logInfo } from '#/server/common/helpers/logging/trace-log.js'
import {
  downloadTripPdfApi,
  getTripApi,
  useCatchRecordingApi
} from '#/server/common/helpers/catch-records/catch-records-api.js'
import { submissionNumberFor } from '#/server/common/helpers/catch-records/catch-record-mappers.js'
import { placeholderController } from '#/server/routes/placeholder/controller.js'

const querySchema = Joi.object({
  version: Joi.string()
    .pattern(/^(original|current|amendment-\d+)$/)
    .optional()
})

// The latest (or "current") version is whichever submission the service
// returns by default
async function submissionToDownload(request) {
  const requested = submissionNumberFor(request.query.version)
  if (requested) {
    return requested
  }
  const detail = await getTripApi(request, request.params.tripId)
  if (!detail) {
    throw Boom.notFound()
  }
  return detail.selectedSubmission?.number ?? detail.submissionCount ?? 1
}

/**
 * "Download PDF": the immutable PDF receipt stored for the submission. It is
 * a not-yet-available page while fishing trips use mock data.
 */
export const pdfController = {
  options: {
    app: { heading: 'Download PDF' },
    validate: {
      query: querySchema,
      failAction: (request, h) =>
        h.redirect(tripPath(request.params.tripId)).takeover()
    }
  },
  async handler(request, h) {
    if (!useCatchRecordingApi()) {
      return placeholderController.handler(request, h)
    }

    const { tripId } = request.params
    const submissionNumber = await submissionToDownload(request)
    const { stream, contentDisposition } = await downloadTripPdfApi(
      request,
      tripId,
      submissionNumber
    )
    logInfo({
      journey: 'CATCH-RECORD-EXPORT',
      reference: tripId,
      entity: 'FISHING-TRIP-PDF',
      fn: 'pdfController',
      message: 'DOWNLOADED',
      data: { submissionNumber },
      logger: request.logger
    })
    return h
      .response(stream)
      .type('application/pdf')
      .header('cache-control', 'no-store')
      .header('content-disposition', contentDisposition)
  }
}
