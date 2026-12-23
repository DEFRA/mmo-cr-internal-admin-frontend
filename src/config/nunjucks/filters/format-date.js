import { format, isDate, isValid, parseISO } from 'date-fns'

export function formatDate(value, formattedDateStr = 'EEE do MMMM yyyy') {
  // Backend records can leave dates unset; show nothing rather than fail the page
  if (value === null || value === undefined || value === '') {
    return ''
  }
  const date = isDate(value) ? value : parseISO(value)

  return isValid(date) ? format(date, formattedDateStr) : ''
}
