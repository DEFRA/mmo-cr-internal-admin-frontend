import Boom from '@hapi/boom'

import {
  loadTrip,
  tripPath
} from '#/server/common/helpers/trips/trip-request.js'
import { logDebug } from '#/server/common/helpers/logging/trace-log.js'
import {
  listTripVersionsApi,
  useCatchRecordingApi
} from '#/server/common/helpers/catch-records/catch-records-api.js'

const LOG_JOURNEY = 'CATCH-RECORD-VIEW'
const LOG_ENTITY = 'FISHING-TRIP-VERSIONS'

const versionHref = (tripId, version, isCurrent) =>
  tripPath(tripId, isCurrent ? '?version=current' : `?version=${version}`)

function mockVersions(request) {
  const { trip } = loadTrip(request)
  const latest = trip.amendments.at(-1)
  const pdfHref = (version) => tripPath(trip.tripId, `/pdf?version=${version}`)

  return [
    ...trip.amendments
      .map((amendment) => {
        const version = `amendment-${amendment.number}`
        return {
          label: `Amendment ${amendment.number}${amendment === latest ? ' (current)' : ''}`,
          href: versionHref(trip.tripId, version, amendment === latest),
          dateTime: amendment.dateTime,
          by: amendment.amendedBy,
          reason: amendment.reason,
          pdfHref: pdfHref(version)
        }
      })
      .reverse(),
    {
      label: 'Original record',
      href: tripPath(trip.tripId, '?version=original'),
      dateTime: trip.createdOn,
      by: trip.createdBy,
      reason: 'Not applicable',
      pdfHref: pdfHref('original')
    }
  ]
}

// Newest first, as the service returns them; a PDF link only when it is stored
async function apiVersions(request) {
  const { tripId } = request.params
  const versions = await listTripVersionsApi(request, tripId)
  if (!versions.length) {
    throw Boom.notFound()
  }
  return versions.map((version) => ({
    ...version,
    href:
      version.version === 'original'
        ? tripPath(tripId, '?version=original')
        : versionHref(tripId, version.version, version.isCurrent),
    pdfHref: version.pdfAvailable
      ? tripPath(tripId, `/pdf?version=${version.version}`)
      : null
  }))
}

export const versionsController = {
  async handler(request, h) {
    const { tripId } = request.params
    const versions = useCatchRecordingApi()
      ? await apiVersions(request)
      : mockVersions(request)
    logDebug({
      journey: LOG_JOURNEY,
      reference: tripId,
      entity: LOG_ENTITY,
      fn: 'versionsController',
      message: 'VIEWED',
      data: { amendmentCount: versions.length - 1 },
      logger: request.logger
    })

    return h.view('fishing-trips/versions/index', {
      pageTitle: `Version history for trip ${tripId}`,
      backLink: { text: 'Back to trip details', href: tripPath(tripId) },
      trip: { tripId },
      versions
    })
  }
}
