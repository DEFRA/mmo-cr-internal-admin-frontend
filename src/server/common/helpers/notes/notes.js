import Boom from '@hapi/boom'

/**
 * Notes are stored newest first and never removed, so a note's number
 * ("Note N", where Note 1 is the oldest) is its position from the end.
 */
export const noteAt = (notes, number) =>
  Number.isInteger(number) && number >= 1 && number <= notes.length
    ? notes[notes.length - number]
    : null

/**
 * Builds a note, optionally as a correction to an earlier note. Only the
 * author of a note can correct it, and a correction cannot itself be corrected.
 */
export function createNote(notes, { text, correctionOf, dateTime }, actor) {
  const note = { author: actor.name, role: actor.role, dateTime, text }

  if (correctionOf) {
    const original = noteAt(notes, correctionOf)

    if (!original || original.correctionOf) {
      throw Boom.badRequest('Note cannot be corrected')
    }
    if (original.author !== actor.name) {
      throw Boom.forbidden('Only the author of a note can correct it')
    }
    note.correctionOf = correctionOf
  }

  return note
}
