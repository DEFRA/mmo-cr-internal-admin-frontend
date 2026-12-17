import {
  loadTrip,
  tripPath
} from '#/server/common/helpers/trips/trip-request.js'
import { logDebug } from '#/server/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'CATCH-RECORD-VIEW'
const LOG_ENTITY = 'FISHING-TRIP-VERSIONS'

export const versionsController = {
  handler(request, h) {
    const { trip } = loadTrip(request)
    const latest = trip.amendments.at(-1)
    logDebug({
      journey: LOG_JOURNEY,
      reference: trip.tripId,
      entity: LOG_ENTITY,
      fn: 'versionsController',
      message: 'VIEWED',
      data: { amendmentCount: trip.amendments.length },
      logger: request.logger
    })

    const versions = [
      ...trip.amendments
        .map((amendment) => ({
          label: `Amendment ${amendment.number}${amendment === latest ? ' (current)' : ''}`,
          href: tripPath(
            trip.tripId,
            amendment === latest
              ? '?version=current'
              : `?version=amendment-${amendment.number}`
          ),
          dateTime: amendment.dateTime,
          by: amendment.amendedBy,
          reason: amendment.reason
        }))
        .reverse(),
      {
        label: 'Original record',
        href: tripPath(trip.tripId, '?version=original'),
        dateTime: trip.createdOn,
        by: trip.createdBy,
        reason: 'Not applicable'
      }
    ]

    return h.view('fishing-trips/versions/index', {
      pageTitle: `Version history for trip ${trip.tripId}`,
      backLink: { text: 'Back to trip details', href: tripPath(trip.tripId) },
      trip,
      versions
    })
  }
}
