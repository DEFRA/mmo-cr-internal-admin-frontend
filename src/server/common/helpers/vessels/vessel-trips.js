import { isGuid } from '../backend/services.js'
import { needsReauthentication } from '../backend/access-tokens.js'
import {
  searchTripsApi,
  useCatchRecordingApi
} from '../catch-records/catch-records-api.js'
import { paginate } from '../forms/pagination.js'
import { logWarn } from '../logging/trace-log.js'
import { filterVesselTrips } from './vessels-service.js'
import { VESSEL_TRIPS_PAGE_SIZE } from './constants.js'

/**
 * Fishing trips for the vessel profile: submitted catch records from the
 * Catch Recording Service for Reference Data vessels (`fromService`),
 * otherwise mock trips. A failing search leaves the rest of the profile usable.
 */
export async function vesselTrips(request, vessel, filters, page = 1) {
  if (!useCatchRecordingApi() || !isGuid(vessel.id)) {
    return {
      ...paginate(
        filterVesselTrips(vessel.trips ?? [], filters),
        page,
        VESSEL_TRIPS_PAGE_SIZE
      ),
      fromService: false,
      unavailable: false
    }
  }

  try {
    const result = await searchTripsApi(
      request,
      {
        vesselId: vessel.id,
        from: filters.from,
        to: filters.to,
        createdBy: filters.user,
        status: filters.status
      },
      page,
      VESSEL_TRIPS_PAGE_SIZE
    )
    return {
      items: result.items.map((trip) => ({
        tripId: trip.tripId,
        endDate: trip.tripEndDate,
        user: trip.createdBy,
        status: trip.status
      })),
      page: result.page,
      totalPages: result.totalPages,
      fromService: true,
      unavailable: false
    }
  } catch (error) {
    if (needsReauthentication(error)) {
      throw error
    }
    logWarn({
      journey: 'VESSEL-VIEW',
      entity: 'VESSEL-TRIPS',
      fn: 'vesselTrips',
      message: 'UNAVAILABLE',
      data: { status: error?.output?.statusCode ?? null },
      logger: request?.logger
    })
    return {
      items: [],
      page: 1,
      totalPages: 1,
      fromService: true,
      unavailable: true
    }
  }
}
