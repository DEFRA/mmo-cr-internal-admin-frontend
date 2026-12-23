import { describe, expect, test } from 'vitest'

import {
  fromApiStatus,
  noteText,
  submissionNumberFor,
  toApiStatus,
  toBreakdownEntry,
  toGear,
  toHistoryEvent,
  toNote,
  toTripDetail,
  toTripRow,
  toTripView,
  toVersionRow,
  withCorrections,
  yesNo
} from './catch-record-mappers.js'

const record = {
  id: 'record-id',
  reference: 'GBR-PH1234-171226-114857',
  tripStartDate: '2026-12-16',
  tripEndDate: '2026-12-17',
  vessel: {
    id: '00000000-0000-4000-8000-000000000011',
    name: 'Achilles',
    pln: 'PH1234',
    adminPort: { code: 'GBPLY', name: 'Plymouth' }
  },
  createdBy: { displayName: 'John Smith', vesselRole: 'Skipper (Master)' },
  retainedCatch: true,
  displayStatus: 'received',
  lateSubmission: false,
  channel: 'app',
  createdAt: '2026-12-17T11:48:57Z',
  receivedAt: '2026-12-17T11:49:10Z',
  submissionCount: 2
}

describe('Catch record mappers', () => {
  test('converts the Admin and API status names and yes/no values', () => {
    expect(toApiStatus('submitted')).toBe('received')
    expect(toApiStatus('late')).toBe('late')
    expect(fromApiStatus('received')).toBe('submitted')
    expect([yesNo(true), yesNo(false), yesNo(null)]).toEqual(['Yes', 'No', ''])
  })

  test('maps a search result to a fishing trips row', () => {
    expect(toTripRow(record)).toEqual({
      tripId: 'GBR-PH1234-171226-114857',
      tripEndDate: '2026-12-17',
      pln: 'PH1234',
      vesselName: 'Achilles',
      vesselId: '00000000-0000-4000-8000-000000000011',
      createdBy: 'John Smith',
      retainedCatch: 'Yes',
      adminPort: 'Plymouth',
      status: 'submitted',
      submissionMethod: 'app',
      createdOn: '2026-12-17T11:48:57Z',
      hasProfile: true
    })
    expect(toTripRow({ reference: 'R', displayStatus: 'late' })).toMatchObject({
      tripEndDate: '',
      vesselName: '',
      createdBy: '',
      retainedCatch: ''
    })
  })

  test('maps the trip details with port snapshots', () => {
    expect(
      toTripDetail({
        ...record,
        departurePort: { nameSnapshot: 'Plymouth' },
        returnPort: null
      })
    ).toMatchObject({
      tripId: 'GBR-PH1234-171226-114857',
      userRole: 'Skipper (Master)',
      departurePort: 'Plymouth',
      returnPort: '',
      portCode: 'GBPLY',
      receivedOn: '2026-12-17T11:49:10Z',
      lateSubmission: 'No'
    })
  })

  test('shows a gear with its measurements and only the weight columns recorded', () => {
    const gear = toGear({
      gear: { name: 'Bottom otter trawl' },
      measurements: [
        { label: 'Mesh size', value: 80, unit: 'mm' },
        { code: 'NETS', value: 2, unit: null }
      ],
      statisticalRectangle: '36E5',
      catches: [
        {
          species: { name: 'Cod', faoCode: 'COD' },
          weightKg: 14,
          retainedWeightKg: 3,
          belowMinimumSizeKg: null,
          discardedKg: null
        }
      ]
    })

    expect(gear).toEqual({
      name: 'Bottom otter trawl',
      measurements: 'Mesh size: 80 mm, NETS: 2',
      subrectangle: '36E5',
      columns: ['Species', 'FAO code', 'Weight (kg)', 'Retained weight (kg)'],
      rows: [['Cod', 'COD', '14.00', '3.00']]
    })
    expect(toGear({})).toEqual({
      name: 'Unknown gear',
      measurements: '–',
      subrectangle: '–',
      columns: ['Species', 'FAO code', 'Weight (kg)'],
      rows: []
    })
  })

  test('describes the version shown like the mock trip versions', () => {
    const amendment = {
      ...record,
      selectedSubmission: { number: 3, isCurrent: true },
      amendment: { reason: 'Corrected weight' },
      gears: []
    }
    const original = {
      ...record,
      selectedSubmission: { number: 1, isCurrent: false, isOriginal: true }
    }

    expect(toTripView(amendment)).toEqual({
      kind: 'latest',
      status: 'submitted',
      amendment: { number: 2, reason: 'Corrected weight' },
      isCurrent: true,
      retainedCatch: 'Yes',
      gears: []
    })
    expect(toTripView(amendment, 'current').kind).toBe('version')
    expect(toTripView(original, 'original')).toMatchObject({
      kind: 'original',
      amendment: undefined
    })
  })

  test('turns version names into submission numbers', () => {
    expect(submissionNumberFor('original')).toBe(1)
    expect(submissionNumberFor('amendment-2')).toBe(3)
    expect(submissionNumberFor('current')).toBeUndefined()
    expect(submissionNumberFor(undefined)).toBeUndefined()
  })

  test('maps history events and names the system actor', () => {
    expect(
      toHistoryEvent({
        occurredAt: '2026-12-17T11:49:10Z',
        action: { code: 'TRIP_RECEIVED', text: 'Trip received' },
        actor: { kind: 'system', id: 'system' }
      })
    ).toEqual({
      dateTime: '2026-12-17T11:49:10Z',
      action: 'Trip received',
      performedBy: 'System'
    })
  })

  test('stores a correction as a prefixed note and reads it back', () => {
    const text = noteText('Weight is 16 kg', 2)

    expect(text).toBe('Correction to note 2: Weight is 16 kg')
    expect(noteText('Plain note')).toBe('Plain note')
    expect(
      toNote({
        sequence: 3,
        text,
        createdAt: '2026-12-17T12:00:00Z',
        author: { displayName: 'Lucy Harper', role: 'Helpline Team' }
      })
    ).toEqual({
      number: 3,
      author: 'Lucy Harper',
      role: 'Helpline Team',
      dateTime: '2026-12-17T12:00:00Z',
      text,
      correctsNumber: 2,
      correctionText: 'Weight is 16 kg'
    })
  })

  test('shows a prefixed note as a correction only of an earlier note by its author', () => {
    const note = (sequence, author, text) =>
      toNote({
        sequence,
        text,
        createdAt: 'x',
        author: { displayName: author }
      })
    const notes = withCorrections([
      note(5, 'Lucy', 'Correction to note 4: Not a correction of a correction'),
      note(4, 'Lucy', 'Correction to note 1: Fixed weight'),
      note(3, 'Sam', 'Correction to note 1: Not my note'),
      note(2, 'Lucy', 'Correction to note 9: No such earlier note'),
      note(1, 'Lucy', 'Weight 15 kg')
    ])

    expect(
      notes.map(({ number, text, correctionOf }) => [
        number,
        text,
        correctionOf
      ])
    ).toEqual([
      [5, 'Correction to note 4: Not a correction of a correction', undefined],
      [4, 'Fixed weight', 1],
      [3, 'Correction to note 1: Not my note', undefined],
      [2, 'Correction to note 9: No such earlier note', undefined],
      [1, 'Weight 15 kg', undefined]
    ])
  })

  test('maps submissions to version rows', () => {
    expect(
      toVersionRow({
        number: 2,
        label: 'Amendment 1',
        isCurrent: true,
        isOriginal: false,
        submittedAt: '2026-12-17T13:00:00Z',
        submittedBy: { kind: 'staff', displayName: 'Lucy Harper' },
        amendmentReason: 'Corrected weight',
        artifacts: { pdf: true, json: true }
      })
    ).toEqual({
      number: 2,
      label: 'Amendment 1 (current)',
      version: 'amendment-1',
      isCurrent: true,
      dateTime: '2026-12-17T13:00:00Z',
      by: 'Lucy Harper',
      reason: 'Corrected weight',
      pdfAvailable: true
    })
    expect(
      toVersionRow({
        number: 1,
        label: 'Original record',
        isOriginal: true,
        artifacts: { pdf: false }
      })
    ).toMatchObject({
      version: 'original',
      reason: 'Not applicable',
      pdfAvailable: false
    })
  })

  test('maps a catch entry to a trip breakdown row', () => {
    expect(
      toBreakdownEntry({
        reference: 'GBR-PH1234-171226-114857',
        tripEndDate: '2026-12-17',
        vessel: { name: 'Achilles', pln: 'PH1234' },
        departureDate: '2026-12-16',
        departurePort: { name: 'Plymouth' },
        returnPort: { name: 'Newlyn' },
        species: { name: 'Cod', faoCode: 'COD' },
        gear: { name: 'Bottom otter trawl' },
        weightKg: 14.5,
        retainedWeightKg: null
      })
    ).toEqual({
      tripEndDate: '2026-12-17',
      tripId: 'GBR-PH1234-171226-114857',
      pln: 'PH1234',
      vesselName: 'Achilles',
      departureDate: '2026-12-16',
      departurePort: 'Plymouth',
      returnPort: 'Newlyn',
      species: 'Cod',
      faoCode: 'COD',
      gearType: 'Bottom otter trawl',
      weight: '14.50',
      retainedWeight: ''
    })
  })

  test('leaves fields empty when the service omits them', () => {
    expect(toTripDetail({ reference: 'R' })).toEqual({
      tripId: 'R',
      vesselId: null,
      vesselName: '',
      pln: '',
      createdBy: '',
      userRole: '',
      tripStartDate: '',
      departurePort: '',
      tripEndDate: '',
      returnPort: '',
      createdOn: '',
      receivedOn: '',
      submissionMethod: undefined,
      adminPort: '',
      portCode: '',
      lateSubmission: '',
      hasProfile: true
    })
    expect(toTripView({ displayStatus: 'late' })).toEqual({
      kind: 'latest',
      status: 'late',
      amendment: undefined,
      isCurrent: false,
      retainedCatch: '',
      gears: []
    })
    expect(
      toTripView({ selectedSubmission: { number: 2 }, amendment: null })
        .amendment
    ).toEqual({ number: 1, reason: '' })
    expect(toBreakdownEntry({ reference: 'R', retainedWeightKg: 0 })).toEqual({
      tripEndDate: '',
      tripId: 'R',
      pln: '',
      vesselName: '',
      departureDate: '',
      departurePort: '',
      returnPort: '',
      species: '',
      faoCode: '',
      gearType: '',
      weight: '–',
      retainedWeight: '0.00'
    })
    expect(
      toHistoryEvent({
        occurredAt: '2026-12-17T10:00:00Z',
        action: { code: 'TRIP_CREATED' },
        actor: { kind: 'user', id: 'u1' }
      })
    ).toEqual({
      dateTime: '2026-12-17T10:00:00Z',
      action: 'TRIP_CREATED',
      performedBy: ''
    })
    expect(toNote({ text: 'Note', createdAt: 'x' })).toEqual({
      number: undefined,
      author: '',
      role: '',
      dateTime: 'x',
      text: 'Note'
    })
    expect(
      toVersionRow({
        number: 3,
        label: 'Amendment 2',
        isOriginal: false,
        amendment: { reason: 'From the amendment' }
      })
    ).toMatchObject({
      label: 'Amendment 2',
      version: 'amendment-2',
      dateTime: '',
      by: '',
      reason: 'From the amendment',
      pdfAvailable: false
    })
    expect(
      toVersionRow({ number: 2, label: 'Amendment 1', isOriginal: false })
        .reason
    ).toBe('')
  })
})
