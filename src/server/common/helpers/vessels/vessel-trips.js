import { getJson } from '../backend/backend-client.js'
import { isBackendEnabled, isGuid } from '../backend/services.js'
import { needsReauthentication } from '../backend/access-tokens.js'
import { paginate } from '../forms/pagination.js'
import { logWarn } from '../logging/trace-log.js'
import { filterVesselTrips } from './vessels-service.js'
import { VESSEL_TRIPS_PAGE_SIZE } from './constants.js'

const SEARCH_PATH = '/v1/admin/catch-records'

// The Admin "Received" status is "submitted" here and "received" in the API
const toApiStatus = (status) => (status === 'submitted' ? 'received' : status)
const fromApiStatus = (status) => (status === 'received' ? 'submitted' : status)

export const toVesselTrip = (record) => ({
  tripId: record.reference,
  endDate: record.tripEndDate ?? '',
  user: record.createdBy?.displayName ?? '',
  status: fromApiStatus(record.displayStatus)
})

async function searchApiTrips(request, vesselId, filters, page) {
  const query = {
    vesselId,
    tripEndFrom: filters.from ?? undefined,
    tripEndTo: filters.to ?? undefined,
    createdBy: filters.user?.trim() || undefined,
    status: (filters.status ?? []).map(toApiStatus),
    pageSize: VESSEL_TRIPS_PAGE_SIZE
  }
  const fetchPage = (pageNumber) =>
    getJson(request, 'catchRecording', SEARCH_PATH, {
      ...query,
      page: pageNumber
    })

  let currentPage = Math.max(1, page)
  let result = await fetchPage(currentPage)
  const totalPages = Math.max(1, result.totalPages ?? 1)
  if (currentPage > totalPages) {
    currentPage = totalPages
    result = await fetchPage(currentPage)
  }

  return {
    items: (result.items ?? []).map(toVesselTrip),
    page: currentPage,
    totalPages,
    unavailable: false
  }
}

/**
 * Fishing trips for the vessel profile: submitted catch records from the
 * Catch Recording Service for Reference Data vessels, otherwise mock trips.
 * A failing search leaves the rest of the profile usable.
 */
export async function vesselTrips(request, vessel, filters, page = 1) {
  if (!isBackendEnabled('catchRecording') || !isGuid(vessel.id)) {
    return {
      ...paginate(
        filterVesselTrips(vessel.trips ?? [], filters),
        page,
        VESSEL_TRIPS_PAGE_SIZE
      ),
      unavailable: false
    }
  }

  try {
    return await searchApiTrips(request, vessel.id, filters, page)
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
    return { items: [], page: 1, totalPages: 1, unavailable: true }
  }
}
