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
import { logDebug, logWarn } from '#/server/common/helpers/logging/trace-log.js'
import {
  getTripApi,
  tripHistoryApi,
  tripNotesApi,
  useCatchRecordingApi
} from '#/server/common/helpers/catch-records/catch-records-api.js'
import {
  submissionNumberFor,
  toTripDetail,
  toTripView
} from '#/server/common/helpers/catch-records/catch-record-mappers.js'
import { needsReauthentication } from '#/server/common/helpers/backend/access-tokens.js'
import { takeError } from '#/server/common/helpers/banner.js'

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

function renderProfile(request, h, model) {
  const { query } = request
  const { trip, view, history } = model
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
    creatorHref: model.creatorHref,
    methodLabel: submissionMethod(trip.submissionMethod)?.label,
    hasAmendments: model.hasAmendments,
    pdfHref: tripPath(
      trip.tripId,
      query.version ? `/pdf?version=${query.version}` : '/pdf'
    ),
    history: history.items,
    historyUnavailable: Boolean(history.unavailable),
    notesUnavailable: Boolean(model.notesUnavailable),
    noteError: takeError(request),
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

function mockProfile(request, h) {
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

  const creator = store.users.find((user) => user.fullName === trip.createdBy)
  return renderProfile(request, h, {
    trip,
    view,
    history: paginate(
      trip.history,
      query['history-page'],
      TRIP_HISTORY_PAGE_SIZE
    ),
    creatorHref: creator ? `/users/${creator.id}` : null,
    hasAmendments: trip.amendments.length > 0
  })
}

/**
 * History and notes need their own capabilities; when either cannot be read
 * the rest of the trip is still shown.
 */
async function optional(request, section, load) {
  try {
    return await load()
  } catch (error) {
    if (needsReauthentication(error)) {
      throw error
    }
    logWarn({
      journey: LOG_JOURNEY,
      reference: request.params.tripId,
      entity: LOG_ENTITY,
      fn: 'profileController',
      message: `${section}-UNAVAILABLE`,
      data: { status: error?.output?.statusCode ?? null },
      logger: request.logger
    })
    return null
  }
}

async function apiProfile(request, h) {
  const { tripId } = request.params
  const { query } = request
  const detail = await getTripApi(
    request,
    tripId,
    submissionNumberFor(query.version)
  )
  // "current" is the latest amendment, so a record with none has no current
  const hasAmendments = (detail?.submissionCount ?? 1) > 1
  if (!detail || (query.version === 'current' && !hasAmendments)) {
    throw Boom.notFound()
  }

  const [history, notes] = await Promise.all([
    optional(request, 'HISTORY', () =>
      tripHistoryApi(
        request,
        detail.reference,
        query['history-page'],
        TRIP_HISTORY_PAGE_SIZE
      )
    ),
    optional(request, 'NOTES', () => tripNotesApi(request, detail.reference))
  ])

  return renderProfile(request, h, {
    trip: { ...toTripDetail(detail), notes: notes ?? [] },
    view: toTripView(detail, query.version),
    history: history ?? {
      items: [],
      page: 1,
      totalPages: 1,
      unavailable: true
    },
    notesUnavailable: notes === null,
    creatorHref: null,
    hasAmendments: hasAmendments || Boolean(detail.amended)
  })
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
    return useCatchRecordingApi()
      ? apiProfile(request, h)
      : mockProfile(request, h)
  }
}
