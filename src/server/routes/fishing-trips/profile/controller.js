import Boom from '@hapi/boom'
import Joi from 'joi'

import {
  submissionMethod,
  tripVersion
} from '#/server/common/helpers/trips/trips-service.js'
import { TRIP_HISTORY_PAGE_SIZE } from '#/server/common/helpers/trips/constants.js'
import {
  loadTrip,
  tripPath
} from '#/server/common/helpers/trips/trip-request.js'
import {
  buildPagination,
  paginate
} from '#/server/common/helpers/forms/pagination.js'
import { listHref } from '#/server/common/helpers/search-state.js'
import { ARCHIVED_LAYOUT_KEYS } from '#/server/routes/trip-layouts/controller.js'
import { logDebug } from '#/server/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'CATCH-RECORD-VIEW'
const LOG_ENTITY = 'FISHING-TRIP'

const querySchema = Joi.object({
  version: Joi.string()
    .pattern(/^(original|current|amendment-\d+)$/)
    .optional(),
  'history-page': Joi.number().integer().min(1).default(1),
  // Archived layout links pass the prototype's layout key; the page is the same
  layout: Joi.string()
    .valid(...ARCHIVED_LAYOUT_KEYS)
    .optional()
})

function versionNotice(trip, view) {
  const versionsHref = tripPath(trip.tripId, '/versions')

  if (view.kind === 'original') {
    return {
      text: `Original record submitted by ${trip.createdBy} on`,
      dateTime: trip.createdOn
    }
  }
  if (!view.amendment) {
    return null
  }

  const label = `Amendment ${view.amendment.number}${view.isCurrent ? ' (current)' : ''}`
  if (view.kind === 'latest') {
    return {
      text: `You are viewing ${label}.`,
      linkText: 'View amended records',
      href: versionsHref
    }
  }
  if (view.isCurrent) {
    return {
      text: `You are viewing ${label}.`,
      linkText: 'Return to trip details',
      href: tripPath(trip.tripId)
    }
  }
  return {
    text: `You are viewing ${label}.`,
    linkText: 'Return to amended records',
    href: versionsHref
  }
}

export const profileController = {
  options: {
    validate: {
      query: querySchema,
      failAction: (request, h) =>
        h.redirect(tripPath(request.params.tripId)).takeover()
    }
  },
  handler(request, h) {
    const { store, trip } = loadTrip(request)
    const { query } = request
    const requested =
      query.version === 'current'
        ? `amendment-${trip.amendments.at(-1)?.number}`
        : query.version
    const view = tripVersion(trip, requested)

    if (!view) {
      throw Boom.notFound()
    }

    const history = paginate(
      trip.history,
      query['history-page'],
      TRIP_HISTORY_PAGE_SIZE
    )
    const creator = store.users.find((user) => user.fullName === trip.createdBy)
    logDebug({
      journey: LOG_JOURNEY,
      reference: trip.tripId,
      entity: LOG_ENTITY,
      fn: 'profileController',
      message: 'VIEWED',
      data: { version: view.kind },
      logger: request.logger
    })

    return h.view('fishing-trips/profile/index', {
      pageTitle: `Trip ${trip.tripId}`,
      backLink: {
        text: 'Back to fishing trips',
        href: listHref(request, '/fishing-trips')
      },
      trip,
      view: { ...view, isVersionView: Boolean(query.version) },
      caption:
        view.kind === 'original' ? 'Original submitted record' : 'Trip details',
      notice: versionNotice(
        trip,
        query.version === 'current' ? { ...view, kind: 'version' } : view
      ),
      creatorHref: creator ? `/users/${creator.id}` : null,
      methodLabel: submissionMethod(trip.submissionMethod)?.label,
      hasAmendments: trip.amendments.length > 0,
      history: history.items,
      historyPagination: buildPagination({
        basePath: tripPath(trip.tripId),
        query,
        page: history.page,
        totalPages: history.totalPages,
        pageParam: 'history-page',
        hash: '#history'
      })
    })
  }
}
