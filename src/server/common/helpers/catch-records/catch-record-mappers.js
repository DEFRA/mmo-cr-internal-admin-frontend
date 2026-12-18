// Maps Catch Recording Service admin API responses onto the shapes the Admin
// fishing trip, trip breakdown and vessel pages already render.

const NOT_RECORDED = '–'
export const NOTE_MAX_LENGTH = 2000
const WEIGHT_DECIMALS = 2
const CORRECTION_PREFIX = /^Correction to note (\d+): ([\s\S]*)$/

// The Admin "Received" status value is "submitted"; the API calls it "received"
export const toApiStatus = (status) =>
  status === 'submitted' ? 'received' : status
export const fromApiStatus = (status) =>
  status === 'received' ? 'submitted' : status

export const yesNo = (value) => {
  if (value === true) {
    return 'Yes'
  }
  return value === false ? 'No' : ''
}

export const formatWeight = (value) =>
  value === null || value === undefined
    ? NOT_RECORDED
    : Number(value).toFixed(WEIGHT_DECIMALS)

const portName = (port) => port?.nameSnapshot ?? port?.name ?? ''

/** A row of the fishing trips list (and of a vessel's fishing trips). */
export function toTripRow(record) {
  return {
    tripId: record.reference,
    tripEndDate: record.tripEndDate ?? '',
    pln: record.vessel?.pln ?? '',
    vesselName: record.vessel?.name ?? '',
    vesselId: record.vessel?.id ?? null,
    createdBy: record.createdBy?.displayName ?? '',
    retainedCatch: yesNo(record.retainedCatch),
    adminPort: record.vessel?.adminPort?.name ?? '',
    status: fromApiStatus(record.displayStatus),
    submissionMethod: record.channel,
    createdOn: record.createdAt ?? '',
    hasProfile: true
  }
}

const measurementText = ({ label, code, value, unit }) => {
  const amount = [value, unit]
    .filter((part) => part !== null && part !== undefined && part !== '')
    .join(' ')
  return [label ?? code, amount].filter(Boolean).join(': ')
}

const hasValue = (catches, field) =>
  catches.some((item) => item[field] !== null && item[field] !== undefined)

// Optional weight columns appear only when at least one catch records them
const OPTIONAL_WEIGHTS = [
  ['retainedWeightKg', 'Retained weight (kg)'],
  ['belowMinimumSizeKg', 'Below minimum size (kg)'],
  ['discardedKg', 'Discarded (kg)']
]

export function toGear(gear) {
  const catches = gear.catches ?? []
  const optional = OPTIONAL_WEIGHTS.filter(([field]) =>
    hasValue(catches, field)
  )
  return {
    name: gear.gear?.name ?? 'Unknown gear',
    measurements:
      (gear.measurements ?? []).map(measurementText).join(', ') || NOT_RECORDED,
    subrectangle: gear.statisticalRectangle ?? NOT_RECORDED,
    columns: [
      'Species',
      'FAO code',
      'Weight (kg)',
      ...optional.map(([, label]) => label)
    ],
    rows: catches.map((item) => [
      item.species?.name ?? '',
      item.species?.faoCode ?? '',
      formatWeight(item.weightKg),
      ...optional.map(([field]) => formatWeight(item[field]))
    ])
  }
}

/** The trip fields shared by every version of the record. */
export function toTripDetail(detail) {
  return {
    tripId: detail.reference,
    vesselId: detail.vessel?.id ?? null,
    vesselName: detail.vessel?.name ?? '',
    pln: detail.vessel?.pln ?? '',
    createdBy: detail.createdBy?.displayName ?? '',
    userRole: detail.createdBy?.vesselRole ?? '',
    tripStartDate: detail.tripStartDate ?? '',
    departurePort: portName(detail.departurePort),
    tripEndDate: detail.tripEndDate ?? '',
    returnPort: portName(detail.returnPort),
    createdOn: detail.createdAt ?? '',
    receivedOn: detail.receivedAt ?? '',
    submissionMethod: detail.channel,
    adminPort: detail.vessel?.adminPort?.name ?? '',
    portCode: detail.vessel?.adminPort?.code ?? '',
    lateSubmission: yesNo(detail.lateSubmission),
    hasProfile: true
  }
}

/**
 * The version being shown, in the shape of the mock `tripVersion` result:
 * `kind` is 'original' (version=original), 'version' (any other version
 * link) or 'latest' (no version requested).
 */
export function toTripView(detail, requestedVersion) {
  const selected = detail.selectedSubmission ?? {}
  let kind = 'latest'
  if (requestedVersion === 'original') {
    kind = 'original'
  } else if (requestedVersion) {
    kind = 'version'
  }
  const amendmentNumber = (selected.number ?? 1) - 1

  return {
    kind,
    status: fromApiStatus(detail.displayStatus),
    amendment:
      amendmentNumber > 0
        ? { number: amendmentNumber, reason: detail.amendment?.reason ?? '' }
        : undefined,
    isCurrent: Boolean(selected.isCurrent),
    retainedCatch: yesNo(detail.retainedCatch),
    gears: (detail.gears ?? []).map(toGear)
  }
}

/** Admin version names ('original', 'amendment-N') as submission numbers. */
export function submissionNumberFor(version) {
  if (version === 'original') {
    return 1
  }
  const match = /^amendment-(\d+)$/.exec(version ?? '')
  return match ? Number(match[1]) + 1 : undefined
}

const actorName = (actor) =>
  actor?.displayName ?? (actor?.kind === 'system' ? 'System' : '')

export const toHistoryEvent = (item) => ({
  dateTime: item.occurredAt,
  action: item.action?.text ?? item.action?.code ?? '',
  performedBy: actorName(item.actor)
})

/**
 * The API has no correction link, so a correction is stored with a
 * "Correction to note N: " prefix. `number` is the note's sequence on the
 * record ("Note N"); `correctsNumber` is the note a prefixed text refers to.
 */
export function toNote(note) {
  const match = CORRECTION_PREFIX.exec(note.text ?? '')
  return {
    number: note.sequence,
    author: note.author?.displayName ?? '',
    role: note.author?.role ?? '',
    dateTime: note.createdAt,
    text: note.text,
    ...(match && { correctsNumber: Number(match[1]), correctionText: match[2] })
  }
}

/**
 * Whether `note` may be corrected by `authorName`: as with session notes, only
 * its author can, and a correction cannot itself be corrected.
 */
export const canCorrect = (note, authorName) =>
  Boolean(note) && !note.correctionOf && note.author === authorName

/**
 * A prefixed note is shown as a correction only when it refers to an earlier
 * note by the same author that is not itself a correction; otherwise its text
 * is shown as written.
 */
export function withCorrections(notes) {
  const byNumber = new Map()
  const oldestFirst = [...notes].sort((a, b) => a.number - b.number)
  for (const note of oldestFirst) {
    const { correctsNumber, correctionText, ...shown } = note
    const original = byNumber.get(correctsNumber)
    const isCorrection =
      correctsNumber < note.number && canCorrect(original, note.author)
    byNumber.set(
      note.number,
      isCorrection
        ? { ...shown, text: correctionText, correctionOf: correctsNumber }
        : shown
    )
  }
  return notes.map((note) => byNumber.get(note.number))
}

export const noteText = (text, correctionOf) =>
  correctionOf ? `Correction to note ${correctionOf}: ${text}` : text

export function toVersionRow(submission) {
  return {
    number: submission.number,
    label: submission.isCurrent
      ? `${submission.label} (current)`
      : submission.label,
    version: submission.isOriginal
      ? 'original'
      : `amendment-${submission.number - 1}`,
    isCurrent: submission.isCurrent,
    dateTime: submission.submittedAt ?? '',
    by: actorName(submission.submittedBy),
    reason: submission.isOriginal
      ? 'Not applicable'
      : (submission.amendmentReason ?? submission.amendment?.reason ?? ''),
    pdfAvailable: Boolean(submission.artifacts?.pdf)
  }
}

/** A row of the trip breakdown (one per gear and catch). */
export function toBreakdownEntry(entry) {
  return {
    tripEndDate: entry.tripEndDate ?? '',
    tripId: entry.reference,
    pln: entry.vessel?.pln ?? '',
    vesselName: entry.vessel?.name ?? '',
    departureDate: entry.departureDate ?? '',
    departurePort: portName(entry.departurePort),
    returnPort: portName(entry.returnPort),
    species: entry.species?.name ?? '',
    faoCode: entry.species?.faoCode ?? '',
    gearType: entry.gear?.name ?? '',
    weight: formatWeight(entry.weightKg),
    retainedWeight:
      entry.retainedWeightKg === null || entry.retainedWeightKg === undefined
        ? ''
        : formatWeight(entry.retainedWeightKg)
  }
}
