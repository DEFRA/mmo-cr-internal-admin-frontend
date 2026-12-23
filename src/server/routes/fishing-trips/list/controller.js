import Joi from 'joi'

import { getStore } from '#/server/common/helpers/admin-store/admin-store.js'
import {
  searchTrips,
  tripsToCsv
} from '#/server/common/helpers/trips/trips-service.js'
import {
  SUBMISSION_METHODS,
  TRIPS_PAGE_SIZE
} from '#/server/common/helpers/trips/constants.js'
import { TRIP_STATUSES } from '#/server/common/helpers/vessels/constants.js'
import {
  buildPagination,
  paginate
} from '#/server/common/helpers/forms/pagination.js'
import { logDebug, logInfo } from '#/server/common/helpers/logging/trace-log.js'
import { toIsoDate } from '#/server/common/helpers/vessels/vessels-service.js'
import {
  exportTripsApi,
  searchErrorMessage,
  searchTripsApi,
  useCatchRecordingApi
} from '#/server/common/helpers/catch-records/catch-records-api.js'
import { flashError, takeError } from '#/server/common/helpers/banner.js'
import { exportHref } from '#/server/common/helpers/csv/csv.js'

const LOG_JOURNEY = 'CATCH-RECORD-SEARCH'
const LOG_ENTITY = 'FISHING-TRIPS'

const text = Joi.string().trim().allow('').max(100).default('')
const datePart = Joi.string().trim().allow('').max(4).default('')
const listOf = (values) =>
  Joi.array()
    .items(Joi.string().valid(...values))
    .single()
    .default([])

const querySchema = Joi.object({
  s: text,
  'trip-end-date-from-day': datePart,
  'trip-end-date-from-month': datePart,
  'trip-end-date-from-year': datePart,
  'trip-end-date-to-day': datePart,
  'trip-end-date-to-month': datePart,
  'trip-end-date-to-year': datePart,
  vessel: text,
  'created-by': text,
  status: listOf(TRIP_STATUSES.map((status) => status.value)),
  'submission-method': listOf(SUBMISSION_METHODS.map((method) => method.value)),
  page: Joi.number().integer().min(1).default(1)
})

const dateFrom = (query, prefix) => ({
  day: query[`${prefix}-day`],
  month: query[`${prefix}-month`],
  year: query[`${prefix}-year`]
})

const checked = (options, selected) =>
  options.map(({ value, text: label }) => ({
    value,
    text: label,
    checked: selected.includes(value)
  }))

function filterGroups(query, range) {
  return [
    {
      type: 'date-range',
      name: 'trip-end-date',
      legend: 'Trip end date',
      value: range
    },
    {
      type: 'text',
      name: 'vessel',
      legend: 'Vessel',
      hint: 'Search by vessel name, PLN or RSS number',
      value: query.vessel
    },
    {
      type: 'text',
      name: 'created-by',
      legend: 'Created by',
      value: query['created-by']
    },
    {
      name: 'status',
      legend: 'Status',
      items: checked(TRIP_STATUSES, query.status)
    },
    {
      name: 'submission-method',
      legend: 'Submission method',
      items: checked(SUBMISSION_METHODS, query['submission-method'])
    }
  ]
}

const dateRange = (query) => ({
  from: dateFrom(query, 'trip-end-date-from'),
  to: dateFrom(query, 'trip-end-date-to')
})

const searchFilters = (query) => ({
  s: query.s,
  ...dateRange(query),
  vessel: query.vessel,
  createdBy: query['created-by'],
  status: query.status,
  submissionMethod: query['submission-method']
})

// The service takes ISO dates; incomplete or invalid dates are left out
const apiFilters = (query) => {
  const filters = searchFilters(query)
  return {
    ...filters,
    from: toIsoDate(filters.from),
    to: toIsoDate(filters.to)
  }
}

const matchingTrips = (request) =>
  searchTrips(getStore(request).trips, searchFilters(request.query))

async function findTrips(request) {
  const { query } = request
  if (!useCatchRecordingApi()) {
    const trips = matchingTrips(request)
    return {
      ...paginate(trips, query.page, TRIPS_PAGE_SIZE),
      total: trips.length
    }
  }
  try {
    return await searchTripsApi(
      request,
      apiFilters(query),
      query.page,
      TRIPS_PAGE_SIZE
    )
  } catch (error) {
    const message = searchErrorMessage(error)
    if (!message) {
      throw error
    }
    return { items: [], page: 1, totalPages: 1, total: 0, searchError: message }
  }
}

export const listController = {
  options: {
    validate: {
      query: querySchema,
      failAction: (_request, h) => h.redirect('/fishing-trips').takeover()
    }
  },
  async handler(request, h) {
    const { query } = request
    const range = dateRange(query)
    const { items, page, totalPages, total, searchError } =
      await findTrips(request)
    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'listController',
      message: searchError ? 'REFUSED' : 'SUCCESS',
      data: { resultCount: total, page },
      logger: request.logger
    })

    return h.view('fishing-trips/list/index', {
      pageTitle: 'Fishing trips',
      trips: items,
      searchError: searchError ?? takeError(request),
      search: query.s,
      filters: {
        groups: filterGroups(query, range),
        clearHref: '/fishing-trips'
      },
      pagination: buildPagination({
        basePath: '/fishing-trips',
        query,
        page,
        totalPages
      })
    })
  }
}

export const exportController = {
  options: {
    validate: {
      query: querySchema,
      failAction: (_request, h) => h.redirect('/fishing-trips').takeover()
    }
  },
  async handler(request, h) {
    if (useCatchRecordingApi()) {
      return exportFromApi(request, h)
    }
    const trips = matchingTrips(request)
    const csv = tripsToCsv(getStore(request), trips)
    logInfo({
      journey: 'CATCH-RECORD-EXPORT',
      entity: LOG_ENTITY,
      fn: 'exportController',
      message: 'EXPORTED',
      data: { rowCount: trips.length },
      logger: request.logger
    })
    return h
      .response(csv)
      .type('text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="fishing-trips.csv"')
  }
}

/**
 * The service streams the CSV; a refused export (too many rows, a search
 * term that is too short) returns to the list with the reason shown.
 */
async function exportFromApi(request, h) {
  let download
  try {
    download = await exportTripsApi(request, apiFilters(request.query))
  } catch (error) {
    const message = searchErrorMessage(error)
    if (!message) {
      throw error
    }
    flashError(request, message)
    return h.redirect(exportHref('/fishing-trips', request.query))
  }
  logInfo({
    journey: 'CATCH-RECORD-EXPORT',
    entity: LOG_ENTITY,
    fn: 'exportController',
    message: 'EXPORTED',
    data: { streamed: true },
    logger: request.logger
  })
  return h
    .response(download.stream)
    .type('text/csv; charset=utf-8')
    .header('cache-control', 'no-store')
    .header('content-disposition', download.contentDisposition)
}
