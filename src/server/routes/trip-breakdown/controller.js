import Joi from 'joi'

import { getStore } from '#/server/common/helpers/admin-store/admin-store.js'
import {
  TRIP_BREAKDOWN_PAGE_SIZE,
  allCatchEntries,
  catchEntriesToCsv,
  searchCatchEntries
} from '#/server/common/helpers/trip-breakdown/breakdown-service.js'
import { exportHref } from '#/server/common/helpers/csv/csv.js'
import {
  buildPagination,
  paginate
} from '#/server/common/helpers/forms/pagination.js'
import { logDebug, logInfo } from '#/server/common/helpers/logging/trace-log.js'
import { toIsoDate } from '#/server/common/helpers/vessels/vessels-service.js'
import {
  exportBreakdownApi,
  searchBreakdownApi,
  searchErrorMessage,
  useCatchRecordingApi
} from '#/server/common/helpers/catch-records/catch-records-api.js'
import { flashError, takeError } from '#/server/common/helpers/banner.js'

const LOG_JOURNEY = 'CATCH-ENTRY-SEARCH'
const LOG_ENTITY = 'TRIP-BREAKDOWN'

const text = Joi.string().trim().allow('').max(100).default('')
const shortText = Joi.string().trim().allow('').max(10).default('')

const querySchema = Joi.object({
  s: text,
  'trip-end-date-from-day': shortText,
  'trip-end-date-from-month': shortText,
  'trip-end-date-from-year': shortText,
  'trip-end-date-to-day': shortText,
  'trip-end-date-to-month': shortText,
  'trip-end-date-to-year': shortText,
  vessel: text,
  'admin-port': text,
  species: text,
  'gear-type': text,
  port: text,
  'weight-min': shortText,
  'weight-max': shortText,
  page: Joi.number().integer().min(1).default(1)
})

const validateQuery = {
  query: querySchema,
  failAction: (_request, h) => h.redirect('/trip-breakdown').takeover()
}

const datePart = (query, prefix) => ({
  day: query[`${prefix}-day`],
  month: query[`${prefix}-month`],
  year: query[`${prefix}-year`]
})

const dateRange = (query) => ({
  from: datePart(query, 'trip-end-date-from'),
  to: datePart(query, 'trip-end-date-to')
})

const searchFilters = (query) => ({
  s: query.s,
  ...dateRange(query),
  vessel: query.vessel,
  adminPort: query['admin-port'],
  species: query.species,
  gearType: query['gear-type'],
  port: query.port,
  weightMin: query['weight-min'],
  weightMax: query['weight-max']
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

const matchingEntries = (query) =>
  searchCatchEntries(allCatchEntries(), searchFilters(query))

async function findEntries(request) {
  const { query } = request
  if (!useCatchRecordingApi()) {
    const entries = matchingEntries(query)
    return {
      ...paginate(entries, query.page, TRIP_BREAKDOWN_PAGE_SIZE),
      total: entries.length
    }
  }
  try {
    return await searchBreakdownApi(
      request,
      apiFilters(query),
      query.page,
      TRIP_BREAKDOWN_PAGE_SIZE
    )
  } catch (error) {
    const message = searchErrorMessage(error)
    if (!message) {
      throw error
    }
    return { items: [], page: 1, totalPages: 1, total: 0, searchError: message }
  }
}

// Every service entry belongs to a submitted record, so every trip ID links
const linkedTripIds = (request) =>
  useCatchRecordingApi()
    ? null
    : getStore(request)
        .trips.filter((trip) => trip.hasProfile)
        .map((trip) => trip.tripId)

const textFilter = (query, name, legend, hint) => ({
  type: 'text',
  name,
  legend,
  hint,
  value: query[name]
})

function filterGroups(query) {
  return [
    {
      type: 'date-range',
      name: 'trip-end-date',
      legend: 'Trip end date',
      value: dateRange(query)
    },
    textFilter(query, 'vessel', 'Vessel', 'Search by vessel name or PLN'),
    textFilter(query, 'admin-port', 'Admin port'),
    textFilter(query, 'species', 'Species or FAO code'),
    textFilter(query, 'gear-type', 'Gear type'),
    textFilter(query, 'port', 'Port'),
    {
      type: 'number-range',
      name: 'weight',
      legend: 'Weight (kg)',
      parts: [
        { key: 'min', text: 'Minimum', value: query['weight-min'] },
        { key: 'max', text: 'Maximum', value: query['weight-max'] }
      ]
    }
  ]
}

export const listController = {
  options: { validate: validateQuery },
  async handler(request, h) {
    const { query } = request
    const { items, page, totalPages, total, searchError } =
      await findEntries(request)
    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'listController',
      message: searchError ? 'REFUSED' : 'SUCCESS',
      data: { resultCount: total, page },
      logger: request.logger
    })
    const tripsWithProfiles = linkedTripIds(request)

    return h.view('trip-breakdown/index', {
      pageTitle: 'Trip breakdown',
      entries: items,
      linkAllTrips: tripsWithProfiles === null,
      tripsWithProfiles: tripsWithProfiles ?? [],
      searchError: searchError ?? takeError(request),
      search: query.s,
      exportHref: exportHref('/trip-breakdown/export', query),
      filters: { groups: filterGroups(query), clearHref: '/trip-breakdown' },
      pagination: buildPagination({
        basePath: '/trip-breakdown',
        query,
        page,
        totalPages
      })
    })
  }
}

/**
 * "Export trip data": CSV of the catch entries matching the current search
 * and filters.
 */
export const exportController = {
  options: { validate: validateQuery },
  async handler(request, h) {
    if (useCatchRecordingApi()) {
      return exportFromApi(request, h)
    }
    const entries = matchingEntries(request.query)
    const csv = catchEntriesToCsv(entries)
    logInfo({
      journey: 'CATCH-ENTRY-EXPORT',
      entity: LOG_ENTITY,
      fn: 'exportController',
      message: 'EXPORTED',
      data: { rowCount: entries.length },
      logger: request.logger
    })
    return h
      .response(csv)
      .type('text/csv; charset=utf-8')
      .header(
        'content-disposition',
        'attachment; filename="trip-breakdown.csv"'
      )
  }
}

/**
 * The service streams the CSV; a refused export (too many rows, a filter
 * that is too broad) returns to the breakdown with the reason shown.
 */
async function exportFromApi(request, h) {
  let download
  try {
    download = await exportBreakdownApi(request, apiFilters(request.query))
  } catch (error) {
    const message = searchErrorMessage(error)
    if (!message) {
      throw error
    }
    flashError(request, message)
    return h.redirect(exportHref('/trip-breakdown', request.query))
  }
  logInfo({
    journey: 'CATCH-ENTRY-EXPORT',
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
