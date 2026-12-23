import Joi from 'joi'

import {
  toIsoDate,
  vesselStatusLabel,
  vesselUsers
} from '#/server/common/helpers/vessels/vessels-service.js'
import { vesselTrips } from '#/server/common/helpers/vessels/vessel-trips.js'
import {
  TRIP_STATUSES,
  VESSEL_HISTORY_PAGE_SIZE
} from '#/server/common/helpers/vessels/constants.js'
import {
  loadVessel,
  vesselPath
} from '#/server/common/helpers/vessels/vessel-request.js'
import { takeBanner } from '#/server/common/helpers/banner.js'
import {
  buildPagination,
  paginate
} from '#/server/common/helpers/forms/pagination.js'
import { listHref } from '#/server/common/helpers/search-state.js'
import { logDebug } from '#/server/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'VESSEL-VIEW'
const LOG_ENTITY = 'VESSEL'

const datePart = Joi.string().trim().allow('').max(4).default('')

const querySchema = Joi.object({
  'trip-end-date-from-day': datePart,
  'trip-end-date-from-month': datePart,
  'trip-end-date-from-year': datePart,
  'trip-end-date-to-day': datePart,
  'trip-end-date-to-month': datePart,
  'trip-end-date-to-year': datePart,
  user: Joi.string().trim().allow('').max(100).default(''),
  status: Joi.array()
    .items(Joi.string().valid(...TRIP_STATUSES.map((status) => status.value)))
    .single()
    .default([]),
  'history-page': Joi.number().integer().min(1).default(1),
  'trips-page': Joi.number().integer().min(1).default(1)
})

const datePartsFrom = (query, prefix) => ({
  day: query[`${prefix}-day`],
  month: query[`${prefix}-month`],
  year: query[`${prefix}-year`]
})

// Pagination links keep the other tab's page only when it is not the first
const PAGE_PARAMS = new Set(['history-page', 'trips-page'])
const linkQuery = (query) =>
  Object.fromEntries(
    Object.entries(query).filter(
      ([key, value]) => !(PAGE_PARAMS.has(key) && value === 1)
    )
  )

function tripFilterGroups(query, range) {
  return [
    {
      type: 'date-range',
      name: 'trip-end-date',
      legend: 'Trip end date',
      value: range
    },
    { type: 'text', name: 'user', legend: 'User', value: query.user },
    {
      name: 'status',
      legend: 'Status',
      items: TRIP_STATUSES.map(({ value, text }) => ({
        value,
        text,
        checked: query.status.includes(value)
      }))
    }
  ]
}

export const profileController = {
  options: {
    validate: {
      query: querySchema,
      failAction: (request, h) =>
        h.redirect(vesselPath(request.params.vesselId)).takeover()
    }
  },
  async handler(request, h) {
    const { store, vessel } = await loadVessel(request)
    const { query } = request

    const range = {
      from: datePartsFrom(query, 'trip-end-date-from'),
      to: datePartsFrom(query, 'trip-end-date-to')
    }
    const trips = await vesselTrips(
      request,
      vessel,
      {
        from: toIsoDate(range.from),
        to: toIsoDate(range.to),
        user: query.user,
        status: query.status
      },
      query['trips-page']
    )

    logDebug({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'profileController',
      message: 'VIEWED',
      data: {
        tripCount: trips.items.length,
        tripsUnavailable: trips.unavailable
      },
      logger: request.logger
    })

    const history = paginate(
      vessel.history,
      query['history-page'],
      VESSEL_HISTORY_PAGE_SIZE
    )

    return h.view('vessels/profile/index', {
      pageTitle: vessel.name,
      backLink: {
        text: 'Back to vessels',
        href: listHref(request, '/vessels')
      },
      vessel,
      statusText: vesselStatusLabel(vessel.status),
      users: vesselUsers(store, vessel),
      trips: trips.items,
      tripsUnavailable: trips.unavailable,
      tripsPagination: buildPagination({
        basePath: vesselPath(vessel.id),
        query: linkQuery(query),
        page: trips.page,
        totalPages: trips.totalPages,
        pageParam: 'trips-page',
        hash: '#fishing-trips'
      }),
      // Service trips are all submitted records, so every trip ID links
      linkAllTrips: trips.fromService,
      tripsWithProfiles: store.trips
        .filter((trip) => trip.hasProfile)
        .map((trip) => trip.tripId),
      tripFilters: {
        idPrefix: 'trip',
        groups: tripFilterGroups(query, range),
        clearHref: vesselPath(vessel.id, '#fishing-trips')
      },
      history: history.items,
      historyPagination: buildPagination({
        basePath: vesselPath(vessel.id),
        query: linkQuery(query),
        page: history.page,
        totalPages: history.totalPages,
        pageParam: 'history-page',
        hash: '#history'
      }),
      banner: takeBanner(request)
    })
  }
}
