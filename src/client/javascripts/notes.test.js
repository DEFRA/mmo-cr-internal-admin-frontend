// @vitest-environment jsdom
import { initNotes } from './notes.js'

const notesHtml = (form = true) => `
  <div data-module="app-notes">
    <ul>
      <li id="note-2"><button type="button" data-notes-correct="2" hidden>Add correction</button></li>
    </ul>
    ${
      form
        ? `<form>
      <input type="hidden" name="correctionOf" value="" data-notes-correction-input>
      <p data-notes-correction-context hidden>
        Correction to note <span data-notes-correction-number></span>
        <button type="button" data-notes-cancel-correction>Cancel correction</button>
      </p>
      <textarea id="note"></textarea>
    </form>`
        : ''
    }
  </div>`

describe('#initNotes', () => {
  const $ = (selector) => document.querySelector(selector)

  test('Should link the next note to the chosen note until cancelled', () => {
    document.body.innerHTML = notesHtml()
    initNotes()

    expect($('[data-notes-correct]').hidden).toBe(false)

    $('[data-notes-correct]').click()

    expect($('[data-notes-correction-input]').value).toBe('2')
    expect($('[data-notes-correction-number]').textContent).toBe('2')
    expect($('[data-notes-correction-context]').hidden).toBe(false)
    expect(document.activeElement).toBe($('#note'))

    $('[data-notes-cancel-correction]').click()

    expect($('[data-notes-correction-input]').value).toBe('')
    expect($('[data-notes-correction-context]').hidden).toBe(true)
    expect(document.activeElement).toBe($('#note'))
  })

  test('Should leave correction buttons hidden when notes are read only', () => {
    document.body.innerHTML = notesHtml(false)
    initNotes()

    expect($('[data-notes-correct]').hidden).toBe(true)
  })
})
