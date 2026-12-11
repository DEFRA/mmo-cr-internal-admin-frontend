/**
 * Lets the author of a note add a correction to it: "Add correction" links
 * the next note saved to the chosen note, and "Cancel correction" unlinks it.
 */
export function initNotes(root = document) {
  root.querySelectorAll('[data-module="app-notes"]').forEach((notes) => {
    const form = notes.querySelector('form')
    if (!form) {
      return
    }

    const input = form.querySelector('[data-notes-correction-input]')
    const context = form.querySelector('[data-notes-correction-context]')
    const number = form.querySelector('[data-notes-correction-number]')
    const textarea = form.querySelector('textarea')

    const setCorrection = (noteNumber) => {
      input.value = noteNumber ?? ''
      number.textContent = noteNumber ?? ''
      context.hidden = !noteNumber
      textarea.focus()
    }

    notes.querySelectorAll('[data-notes-correct]').forEach((button) => {
      button.hidden = false
      button.addEventListener('click', () =>
        setCorrection(button.dataset.notesCorrect)
      )
    })

    form
      .querySelector('[data-notes-cancel-correction]')
      .addEventListener('click', () => setCorrection(null))
  })
}
