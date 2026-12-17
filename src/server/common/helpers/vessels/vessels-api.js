import { getJson, getStream } from '../backend/backend-client.js'
import { isGuid } from '../backend/services.js'
import { statusCodes } from '../../constants/status-codes.js'

const SERVICE = 'referenceData'
const VESSELS_PATH = '/api/v1/reference-data/vessels'

/**
 * Maps the Reference Data Service vessel representation onto the fields the
 * Admin vessel pages use (the same columns as the service's CSV export).
 */
export function toAdminVessel(item) {
  return {
    id: item.id,
    name: item.name,
    pln: item.pln ?? '',
    rss: item.identifiers?.registrationNumber ?? '',
    administration: item.administration ?? '',
    adminPort: item.adminPort?.name ?? '',
    portCode: item.adminPort?.code ?? '',
    cfr: item.cfr ?? item.identifiers?.cfr ?? '',
    vesselType: item.typeCode ?? '',
    // Only the literal "active" is active; any other status is inactive
    status: item.status === 'active' ? 'active' : 'inactive'
  }
}

/**
 * Query parameters shared by the list and the CSV export. With no status
 * filter both active and inactive vessels are shown, as on the mock list.
 */
function filterParams({ s, adminPort, status = [], administration = [] }) {
  return {
    query: s || undefined,
    adminPort: adminPort || undefined,
    status,
    administration,
    includeInactive: status.length ? undefined : 'true',
    sort: 'name'
  }
}

/**
 * The "Vessel" filter accepts a name or a PLN, but the service combines
 * parameters with AND. An exact PLN match wins; otherwise match on name.
 */
async function vesselParam(request, params, vessel) {
  if (!vessel) {
    return {}
  }
  const byPln = await getJson(request, SERVICE, VESSELS_PATH, {
    ...params,
    pln: vessel,
    offset: 0,
    limit: 1
  })
  return byPln.total > 0 ? { pln: vessel } : { name: vessel }
}

async function searchParams(request, filters) {
  const params = filterParams(filters)
  return { ...params, ...(await vesselParam(request, params, filters.vessel)) }
}

export async function searchVesselsApi(request, filters, page, pageSize) {
  const params = await searchParams(request, filters)
  const fetchPage = (pageNumber) =>
    getJson(request, SERVICE, VESSELS_PATH, {
      ...params,
      offset: (pageNumber - 1) * pageSize,
      limit: pageSize
    })

  let currentPage = Math.max(1, page)
  let result = await fetchPage(currentPage)
  const totalPages = Math.max(1, Math.ceil(result.total / pageSize))
  if (currentPage > totalPages) {
    currentPage = totalPages
    result = await fetchPage(currentPage)
  }

  return {
    items: result.items.map(toAdminVessel),
    page: currentPage,
    totalPages,
    total: result.total
  }
}

/** Every matching vessel as the service's streamed CSV export. */
export async function exportVesselsApi(request, filters) {
  const params = await searchParams(request, filters)
  const { stream, headers } = await getStream(
    request,
    SERVICE,
    VESSELS_PATH,
    { ...params, format: 'csv' },
    'text/csv'
  )
  const date = new Date().toISOString().slice(0, 10)
  return {
    stream,
    contentDisposition:
      headers.get('content-disposition') ??
      `attachment; filename="vessels-${date}.csv"`
  }
}

export async function getVesselApi(request, vesselId) {
  if (!isGuid(vesselId)) {
    return null
  }
  try {
    const item = await getJson(
      request,
      SERVICE,
      `${VESSELS_PATH}/${encodeURIComponent(vesselId)}`,
      undefined,
      `${VESSELS_PATH}/{id}`
    )
    return toAdminVessel(item)
  } catch (error) {
    if (error?.output?.statusCode === statusCodes.notFound) {
      return null
    }
    throw error
  }
}
