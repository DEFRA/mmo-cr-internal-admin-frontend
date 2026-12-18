import { randomUUID } from 'node:crypto'

import { statusCodes } from '../../constants/status-codes.js'
import { getJson, getStream, postJson } from '../backend/backend-client.js'
import { isBackendEnabled } from '../backend/services.js'
import {
  noteText,
  toApiStatus,
  withCorrections,
  toBreakdownEntry,
  toHistoryEvent,
  toNote,
  toTripRow,
  toVersionRow
} from './catch-record-mappers.js'

const SERVICE = 'catchRecording'
const RECORDS_PATH = '/v1/admin/catch-records'
const ENTRIES_PATH = '/v1/admin/catch-entries'
const RECORD_ROUTE = `${RECORDS_PATH}/{reference}`
const NOTES_PAGE_SIZE = 100
// Notes are never deleted; stop after this many pages (10,000 notes)
const MAX_NOTE_PAGES = 100

/** Fishing trips use the Catch Recording Service when it is configured. */
export const useCatchRecordingApi = () => isBackendEnabled(SERVICE)

const recordPath = (reference, suffix = '') =>
  `${RECORDS_PATH}/${encodeURIComponent(reference)}${suffix}`

const isNotFound = (error) => error?.output?.statusCode === statusCodes.notFound

const today = () => new Date().toISOString().slice(0, 10)

// Messages for the search and export validation errors the API returns
const SEARCH_ERRORS = {
  SEARCH_TERM_TOO_SHORT:
    'Enter at least 3 characters to search, or add another filter such as a trip end date',
  INVALID_DATE: 'Enter a real trip end date',
  FILTER_TOO_BROAD:
    'Your filters match too many results. Add more detail to the search or filters',
  EXPORT_TOO_LARGE:
    'There are too many results to export. Add more filters and try again'
}

const CHECK_FILTERS =
  'Check your search and filters, for example that each is 64 characters or fewer'

/** A message for a search or export the API refused, otherwise null. */
export function searchErrorMessage(error) {
  const message = SEARCH_ERRORS[error?.data?.code]
  if (message) {
    return message
  }
  return error?.data?.status === statusCodes.badRequest ? CHECK_FILTERS : null
}

/**
 * Requests a page and, when it is past the last page, the last page instead.
 * `fetchPage` resolves to an API page with `totalPages`.
 */
async function clampedPage(fetchPage, page) {
  let currentPage = Math.max(1, page)
  let result = await fetchPage(currentPage)
  const totalPages = Math.max(1, result.totalPages ?? 1)
  if (currentPage > totalPages) {
    currentPage = totalPages
    result = await fetchPage(currentPage)
  }
  return { result, page: currentPage, totalPages }
}

async function download(request, path, query, accept, route, fallbackName) {
  const { stream, headers } = await getStream(
    request,
    SERVICE,
    path,
    query,
    accept,
    route
  )
  return {
    stream,
    contentDisposition:
      headers.get('content-disposition') ??
      `attachment; filename="${fallbackName}"`
  }
}

/** Fishing trips list filters as Catch Record search parameters. */
export const tripSearchQuery = ({
  s,
  from,
  to,
  vessel,
  vesselId,
  createdBy,
  status = [],
  submissionMethod = []
}) => ({
  s: s?.trim(),
  tripEndFrom: from ?? undefined,
  tripEndTo: to ?? undefined,
  vessel: vessel?.trim(),
  vesselId,
  createdBy: createdBy?.trim(),
  status: status.map(toApiStatus),
  channel: submissionMethod
})

export async function searchTripsApi(request, filters, page, pageSize) {
  const query = tripSearchQuery(filters)
  const { result, ...paging } = await clampedPage(
    (pageNumber) =>
      getJson(request, SERVICE, RECORDS_PATH, {
        ...query,
        page: pageNumber,
        pageSize
      }),
    page
  )
  return {
    ...paging,
    items: (result.items ?? []).map(toTripRow),
    total: result.totalItems ?? 0
  }
}

export function exportTripsApi(request, filters) {
  return download(
    request,
    `${RECORDS_PATH}/export`,
    tripSearchQuery(filters),
    'text/csv',
    undefined,
    `catch-records-${today()}.csv`
  )
}

/** One submission of a record (latest by default), or null if unknown. */
export async function getTripApi(request, reference, submission) {
  try {
    return await getJson(
      request,
      SERVICE,
      recordPath(reference),
      { submission },
      RECORD_ROUTE
    )
  } catch (error) {
    if (isNotFound(error)) {
      return null
    }
    throw error
  }
}

export async function listTripVersionsApi(request, reference) {
  const { items = [] } = await getJson(
    request,
    SERVICE,
    recordPath(reference, '/submissions'),
    undefined,
    `${RECORD_ROUTE}/submissions`
  )
  return items.map(toVersionRow)
}

export async function tripHistoryApi(request, reference, page, pageSize) {
  const { result, ...paging } = await clampedPage(
    (pageNumber) =>
      getJson(
        request,
        SERVICE,
        recordPath(reference, '/history'),
        { page: pageNumber, pageSize },
        `${RECORD_ROUTE}/history`
      ),
    page
  )
  return { ...paging, items: (result.items ?? []).map(toHistoryEvent) }
}

/** Every note on the record, newest first. */
export async function tripNotesApi(request, reference) {
  const notes = []
  for (let page = 1; page <= MAX_NOTE_PAGES; page += 1) {
    const { items = [], totalPages = 1 } = await getJson(
      request,
      SERVICE,
      recordPath(reference, '/notes'),
      { page, pageSize: NOTES_PAGE_SIZE },
      `${RECORD_ROUTE}/notes`
    )
    notes.push(...items.map(toNote))
    if (page >= totalPages) {
      break
    }
  }
  return withCorrections(notes)
}

export function addTripNoteApi(request, reference, text, correctionOf) {
  return postJson(
    request,
    SERVICE,
    recordPath(reference, '/notes'),
    { text: noteText(text, correctionOf) },
    {
      route: `${RECORD_ROUTE}/notes`,
      headers: { 'idempotency-key': randomUUID() }
    }
  )
}

/** The stored PDF receipt of a submission (never regenerated). */
export function downloadTripPdfApi(request, reference, submissionNumber) {
  return download(
    request,
    recordPath(reference, `/submissions/${submissionNumber}/pdf`),
    undefined,
    'application/pdf',
    `${RECORD_ROUTE}/submissions/{submissionNumber}/pdf`,
    `${reference}-submission-${submissionNumber}.pdf`
  )
}

const toWeight = (value) => {
  const number = Number.parseFloat(value)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

/** Trip breakdown filters as catch entry search parameters. */
export const breakdownQuery = ({
  s,
  from,
  to,
  vessel,
  adminPort,
  species,
  gearType,
  port,
  weightMin,
  weightMax
}) => ({
  s: s?.trim(),
  tripEndFrom: from ?? undefined,
  tripEndTo: to ?? undefined,
  vessel: vessel?.trim(),
  adminPort: adminPort?.trim(),
  species: species?.trim(),
  gearType: gearType?.trim(),
  port: port?.trim(),
  weightMin: toWeight(weightMin),
  weightMax: toWeight(weightMax)
})

export async function searchBreakdownApi(request, filters, page, pageSize) {
  const query = breakdownQuery(filters)
  const { result, ...paging } = await clampedPage(
    (pageNumber) =>
      getJson(request, SERVICE, ENTRIES_PATH, {
        ...query,
        page: pageNumber,
        pageSize
      }),
    page
  )
  return {
    ...paging,
    items: (result.items ?? []).map(toBreakdownEntry),
    total: result.totalItems ?? 0
  }
}

export function exportBreakdownApi(request, filters) {
  return download(
    request,
    `${ENTRIES_PATH}/export`,
    breakdownQuery(filters),
    'text/csv',
    undefined,
    `catch-entries-${today()}.csv`
  )
}
