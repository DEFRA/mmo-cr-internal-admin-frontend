import { getStore } from '../admin-store/admin-store.js'
import { isBackendEnabled } from '../backend/services.js'
import { paginate } from '../forms/pagination.js'
import { VESSELS_PAGE_SIZE } from './constants.js'
import { exportVesselsApi, searchVesselsApi } from './vessels-api.js'
import { searchVessels, vesselsToCsv } from './vessels-service.js'

const useApi = () => isBackendEnabled('referenceData')

/**
 * One page of the vessels list: from the Reference Data Service when it is
 * configured, otherwise from the session mock data.
 */
export async function findVessels(request, filters, page) {
  if (useApi()) {
    return searchVesselsApi(request, filters, page, VESSELS_PAGE_SIZE)
  }
  const matches = searchVessels(getStore(request).vessels, filters)
  return {
    ...paginate(matches, page, VESSELS_PAGE_SIZE),
    total: matches.length
  }
}

/** CSV of every vessel matching the search and filters. */
export async function exportVessels(request, filters) {
  if (useApi()) {
    const { stream, contentDisposition } = await exportVesselsApi(
      request,
      filters
    )
    return { body: stream, contentDisposition }
  }
  const matches = searchVessels(getStore(request).vessels, filters)
  return {
    body: vesselsToCsv(matches),
    contentDisposition: 'attachment; filename="vessels.csv"',
    rowCount: matches.length
  }
}
