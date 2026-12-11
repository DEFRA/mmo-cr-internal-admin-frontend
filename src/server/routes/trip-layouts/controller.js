// The prototype's example trip for layout testing (Pots, Trammel net and Dredge gears)
const EXAMPLE_TRIP = '/fishing-trips/C34245202608171402'

// Earlier layout options, in the prototype's order, with the prototype's
// `layout` keys. The variants themselves are not built, so each link opens the
// current trip details page.
const ARCHIVED_LAYOUTS = [
  { key: 'as-is', text: 'A (as-is)' },
  { key: 'c', text: 'C: wider tabs on the right' },
  { key: 'b', text: 'B: two columns, labels above values' },
  { key: 'b2', text: 'B2: split table with vessel and user details' },
  { key: 'e', text: 'E: all sections on one page' },
  { key: 'e2', text: 'E2: vessel and user in trip information' },
  { key: 'f', text: 'F: balanced content columns' },
  { key: 'f2', text: 'F2: full-width catch, paired History and Notes' },
  { key: 'd', text: 'D: more trip information shown' }
]

export const ARCHIVED_LAYOUT_KEYS = ARCHIVED_LAYOUTS.map(({ key }) => key)

export const archiveController = {
  handler(_request, h) {
    return h.view('trip-layouts/archive', {
      pageTitle: 'Archived trip details layouts',
      backLink: { text: 'Back to Back office', href: '/' },
      layouts: ARCHIVED_LAYOUTS.map(({ key, text }) => ({
        text,
        href: `${EXAMPLE_TRIP}?layout=${key}`
      }))
    })
  }
}
