import { createStrings } from './lib/i18n.js'
import { convertClipboardToMarkdown } from './lib/html-to-md.js'
import { renderMarkdown } from './lib/md-render.js'
import {
  formatMarkdownTables,
  extractOutline,
  extractSectionMarkdown,
  getMarkdownStats,
  buildAppendSeparator,
  mergeMarkdownDocuments
} from './lib/md-utils.js'

let S = createStrings()

const state = {
  text: '',
  readOnly: false,
  view: 'preview', // 'preview' | 'split' | 'source'
  smartPaste: true,
  showOutline: false,
  settings: {
    defaultEditorView: 'preview',
    appendSeparator: 'hr',
    recoverHeaderlessTables: true,
    convertTsvToTable: true,
    stripChatChrome: true
  },
  rendered: { html: '', tables: [], codeBlocks: [] },
  undoStack: [],
  redoStack: [],
  session: null
}

// Typing undo debounce state (flushed before any undo/redo/command to prevent race)
let typingTimer = null
let preTypingSnapshot = null
let lastSavedViewJson = ''

// DOM refs
const elWorkspace = document.getElementById('workspace')
const elOutlineDrawer = document.getElementById('outline-drawer')
const elSourcePane = document.getElementById('source-pane')
const elSourceEditor = document.getElementById('source-editor')
const elPreviewPane = document.getElementById('preview-pane')
const elPreviewEmpty = document.getElementById('preview-empty')
const elPreviewContent = document.getElementById('preview-content')
const elPreviewPasteFooter = document.getElementById('preview-paste-footer')
const elFormatBar = document.getElementById('format-bar')

const btnViewPreview = document.getElementById('btn-view-preview')
const btnViewSplit = document.getElementById('btn-view-split')
const btnViewSource = document.getElementById('btn-view-source')
const btnSmartPaste = document.getElementById('btn-smart-paste')
const btnOutline = document.getElementById('btn-outline')
const btnUndo = document.getElementById('btn-undo')
const btnRedo = document.getElementById('btn-redo')
const btnFormatTables = document.getElementById('btn-format-tables')
const btnCopyAll = document.getElementById('btn-copy-all')
const btnExportMd = document.getElementById('btn-export-md')

const elStatusReadOnly = document.getElementById('status-readonly')
const elStatusLines = document.getElementById('status-lines')
const elStatusChars = document.getElementById('status-chars')
const elStatusTables = document.getElementById('status-tables')
const elStatusPasteMode = document.getElementById('status-paste-mode')

const elToast = document.getElementById('toast')
const elToastText = document.getElementById('toast-text')
const elToastAction = document.getElementById('toast-action')
let toastTimer = null

function initStaticLabels() {
  btnViewPreview.textContent = S.preview
  btnViewSplit.textContent = S.split
  btnViewSource.textContent = S.source
  elSourceEditor.setAttribute('aria-label', S.source)
  btnOutline.textContent = S.outline
  btnFormatTables.textContent = S.formatTables
  btnCopyAll.textContent = S.copyMd
  btnExportMd.textContent = S.exportMd
  btnUndo.title = `${S.undo} (${S.modKey}+Z)`
  btnRedo.title = `${S.redo} (${S.modKey}+Shift+Z)`
  elStatusReadOnly.textContent = S.readOnly

  document.getElementById('empty-title').textContent = S.editorEmptyTitle
  document.getElementById('empty-desc').textContent = S.editorEmptyDesc
  document.getElementById('empty-hint-1').textContent = S.editorEmptyHint1
  document.getElementById('empty-hint-2').textContent = S.editorEmptyHint2
  document.getElementById('empty-hint-3').textContent = S.editorEmptyHint3
  document.getElementById('preview-paste-hint').textContent = S.previewPasteHint
}

function showToast(message, actionLabel = null, onAction = null, durationMs = 3600) {
  if (toastTimer) clearTimeout(toastTimer)
  elToastText.textContent = message
  if (actionLabel && onAction) {
    elToastAction.textContent = actionLabel
    elToastAction.classList.remove('hidden')
    elToastAction.onclick = () => {
      hideToast()
      onAction()
    }
  } else {
    elToastAction.classList.add('hidden')
    elToastAction.onclick = null
  }
  elToast.classList.add('visible')
  toastTimer = setTimeout(hideToast, durationMs)
}

function hideToast() {
  elToast.classList.remove('visible')
  if (toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
}

function execCommandCopy(text) {
  const prevActive = document.activeElement
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.left = '-9999px'
  ta.style.top = '0'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.focus({ preventScroll: true })
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(ta)
  if (prevActive && typeof prevActive.focus === 'function') {
    prevActive.focus({ preventScroll: true })
  }
  return ok
}

async function copyToClipboard(text) {
  // Orca isolated frames deny navigator.clipboard permissions by policy; try synchronous execCommand first
  // while user activation is active, and fall back to Clipboard API elsewhere.
  if (typeof location !== 'undefined' && location.protocol === 'orca-plugin-frame:') {
    if (execCommandCopy(text)) return true
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand fallback
    }
  }
  return execCommandCopy(text)
}

function persistViewState() {
  if (!window.orca || !window.orca.document || typeof window.orca.document.setViewState !== 'function') {
    return
  }
  const viewObj = {
    view: state.view,
    showOutline: state.showOutline,
    smartPaste: state.smartPaste,
    previewScrollTop: Math.round(elPreviewPane.scrollTop || 0),
    sourceScrollTop: Math.round(elSourceEditor.scrollTop || 0)
  }
  const serialized = JSON.stringify(viewObj)
  if (serialized === lastSavedViewJson) return
  lastSavedViewJson = serialized
  try {
    window.orca.document.setViewState(viewObj)
  } catch {
    // Ignore view state errors on older Orca builds
  }
}

function pushUndoSnapshot(prevText) {
  if (state.undoStack.length > 0 && state.undoStack[state.undoStack.length - 1] === prevText) {
    return
  }
  state.undoStack.push(prevText)
  if (state.undoStack.length > 100) state.undoStack.shift()
  state.redoStack = []
  updateUndoButtons()
}

function flushPendingTypingUndo() {
  if (typingTimer) {
    clearTimeout(typingTimer)
    typingTimer = null
  }
  if (preTypingSnapshot !== null && preTypingSnapshot !== state.text) {
    pushUndoSnapshot(preTypingSnapshot)
  }
  preTypingSnapshot = null
}

function updateUndoButtons() {
  const hasPendingTyping = preTypingSnapshot !== null && preTypingSnapshot !== state.text
  btnUndo.disabled = state.readOnly || (state.undoStack.length === 0 && !hasPendingTyping)
  btnRedo.disabled = state.readOnly || state.redoStack.length === 0
}

function applyTextChange(nextText, { recordUndo = true, syncSource = true, notifyHost = true } = {}) {
  if (state.readOnly && notifyHost) return
  if (nextText === state.text) return
  if (recordUndo) {
    flushPendingTypingUndo()
    pushUndoSnapshot(state.text)
  }
  state.text = nextText
  if (syncSource && elSourceEditor.value !== nextText) {
    const start = elSourceEditor.selectionStart
    const end = elSourceEditor.selectionEnd
    elSourceEditor.value = nextText
    try {
      elSourceEditor.setSelectionRange(
        Math.min(start, nextText.length),
        Math.min(end, nextText.length)
      )
    } catch {
      // Ignore selection range errors when hidden
    }
  }
  renderAll()
  if (notifyHost && state.session) {
    state.session.change(nextText)
  }
}

function undo() {
  if (state.readOnly) return
  flushPendingTypingUndo()
  if (state.undoStack.length === 0) return
  const prev = state.undoStack.pop()
  state.redoStack.push(state.text)
  applyTextChange(prev, { recordUndo: false })
  updateUndoButtons()
}

function redo() {
  if (state.readOnly) return
  flushPendingTypingUndo()
  if (state.redoStack.length === 0) return
  const next = state.redoStack.pop()
  state.undoStack.push(state.text)
  applyTextChange(next, { recordUndo: false })
  updateUndoButtons()
}

function setView(mode, { persist = true } = {}) {
  const valid = mode === 'preview' || mode === 'split' || mode === 'source' ? mode : 'preview'
  state.view = valid
  btnViewPreview.classList.toggle('active', valid === 'preview')
  btnViewSplit.classList.toggle('active', valid === 'split')
  btnViewSource.classList.toggle('active', valid === 'source')

  for (const button of [btnViewPreview, btnViewSplit, btnViewSource]) {
    button.setAttribute('aria-pressed', String(button.dataset.view === valid))
  }

  elWorkspace.classList.toggle('mode-split', valid === 'split')
  elSourcePane.classList.toggle('hidden', valid === 'preview')
  elPreviewPane.classList.toggle('hidden', valid === 'source')
  elFormatBar.classList.toggle('hidden', valid === 'preview' || state.readOnly)

  if (valid !== 'preview') {
    elSourceEditor.value = state.text
  }
  renderAll()
  if (persist) persistViewState()
}

function updateSmartPasteUI() {
  btnSmartPaste.textContent = state.smartPaste ? `✦ ${S.smartPasteOn}` : S.smartPasteOff
  btnSmartPaste.setAttribute('aria-pressed', String(state.smartPaste))
  btnSmartPaste.classList.toggle('active', state.smartPaste)
  btnSmartPaste.classList.toggle('success', state.smartPaste)
  elStatusPasteMode.textContent = state.smartPaste ? `✦ ${S.smartPasteOn}` : S.smartPasteOff
}

function renderOutline() {
  elOutlineDrawer.classList.toggle('hidden', !state.showOutline)
  btnOutline.setAttribute('aria-expanded', String(state.showOutline))
  btnOutline.classList.toggle('active', state.showOutline)
  if (!state.showOutline) return

  const headings = extractOutline(state.text)
  elOutlineDrawer.innerHTML = ''
  const title = document.createElement('div')
  title.className = 'ed-outline-title'
  title.textContent = S.outline
  elOutlineDrawer.appendChild(title)

  if (headings.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'ed-outline-empty'
    empty.textContent = S.noHeadings
    elOutlineDrawer.appendChild(empty)
    return
  }

  for (const h of headings) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `ed-outline-item lvl-${h.level}`
    btn.textContent = h.text
    btn.title = h.text
    btn.addEventListener('click', () => jumpToHeading(h.line))
    elOutlineDrawer.appendChild(btn)
  }
}

function jumpToHeading(lineIdx) {
  if (state.view !== 'source') {
    const target = elPreviewContent.querySelector(`#cn-h-${lineIdx}`)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }
  if (state.view !== 'preview') {
    const lines = state.text.split('\n')
    let offset = 0
    for (let i = 0; i < lineIdx && i < lines.length; i++) {
      offset += lines[i].length + 1
    }
    elSourceEditor.focus()
    elSourceEditor.setSelectionRange(offset, offset)
  }
}

function renderStats() {
  const stats = getMarkdownStats(state.text)
  elStatusLines.textContent = S.footerLines(stats.lines)
  elStatusChars.textContent = S.footerChars(stats.chars)
  elStatusTables.textContent = S.footerTables(stats.tables)
  elStatusReadOnly.classList.toggle('hidden', !state.readOnly)
  elSourceEditor.readOnly = state.readOnly
  btnFormatTables.disabled = state.readOnly
  updateUndoButtons()
}

function renderAll() {
  renderStats()
  renderOutline()

  if (state.view !== 'source') {
    const isEmpty = state.text.trim() === ''
    elPreviewEmpty.classList.toggle('hidden', !isEmpty)
    elPreviewContent.classList.toggle('hidden', isEmpty)
    elPreviewPasteFooter.classList.toggle('hidden', isEmpty || state.readOnly || state.view !== 'preview')

    if (!isEmpty) {
      state.rendered = renderMarkdown(state.text, S)
      elPreviewContent.innerHTML = state.rendered.html
      if (state.readOnly) {
        for (const box of elPreviewContent.querySelectorAll('.cn-task-box')) box.disabled = true
      }
    } else {
      state.rendered = { html: '', tables: [], codeBlocks: [] }
      elPreviewContent.innerHTML = ''
    }
  }
}

function formatStatsSummary(kind, stats) {
  if (kind === 'tsv') return S.convertedTsv
  if (kind === 'markdown') return S.pastedMarkdown
  if (kind === 'plain') return S.pastedPlain
  const parts = []
  if (stats.tables) parts.push(S.statTables(stats.tables))
  if (stats.headings) parts.push(S.statHeadings(stats.headings))
  if (stats.codeBlocks) parts.push(S.statCodeBlocks(stats.codeBlocks))
  if (stats.inlineCode) parts.push(S.statInlineCode(stats.inlineCode))
  if (stats.lists) parts.push(S.statLists(stats.lists))
  return parts.length > 0 ? `${S.convertedHtml} (${parts.join(' · ')})` : S.convertedHtml
}

function handleSmartPasteEvent(event, { target = 'preview', forcePlain = false } = {}) {
  if (state.readOnly) return
  const dt = event.clipboardData
  if (!dt) return

  const html = dt.getData('text/html') || ''
  const plain = dt.getData('text/plain') || ''
  if (!html && !plain) return

  event.preventDefault()

  const useSmart = state.smartPaste && !forcePlain
  let inserted = plain
  let kind = 'plain'
  let stats = { tables: 0, headings: 0, codeBlocks: 0, inlineCode: 0, lists: 0 }

  if (useSmart) {
    const converted = convertClipboardToMarkdown({
      html,
      plain,
      options: {
        recoverHeaderlessTables: state.settings.recoverHeaderlessTables,
        convertTsvToTable: state.settings.convertTsvToTable,
        stripChatChrome: state.settings.stripChatChrome
      }
    })
    inserted = converted.markdown
    kind = converted.kind
    stats = converted.stats
  }

  const beforeText = state.text

  if (target === 'source') {
    const start = elSourceEditor.selectionStart
    const end = elSourceEditor.selectionEnd
    const nextText = beforeText.slice(0, start) + inserted + beforeText.slice(end)
    applyTextChange(nextText)
    const caret = start + inserted.length
    elSourceEditor.setSelectionRange(caret, caret)

    if (useSmart && (kind === 'html' || kind === 'tsv') && plain && inserted !== plain) {
      showToast(formatStatsSummary(kind, stats), S.switchToPlain, () => {
        const plainText = beforeText.slice(0, start) + plain + beforeText.slice(end)
        applyTextChange(plainText)
        elSourceEditor.setSelectionRange(start + plain.length, start + plain.length)
      })
    } else if (useSmart && kind === 'markdown') {
      showToast(S.pastedMarkdown)
    }
  } else {
    // Preview mode: replace if empty, otherwise append with configured separator
    const sep = beforeText.trim() ? buildAppendSeparator(state.settings.appendSeparator) : ''
    const nextText = beforeText.trim() ? beforeText.trimEnd() + sep + inserted : inserted
    applyTextChange(nextText)
    requestAnimationFrame(() => {
      elPreviewPane.scrollTo({ top: elPreviewPane.scrollHeight, behavior: 'smooth' })
    })

    if (useSmart && (kind === 'html' || kind === 'tsv') && plain && inserted !== plain) {
      showToast(formatStatsSummary(kind, stats), S.switchToPlain, () => {
        const plainNext = beforeText.trim() ? beforeText.trimEnd() + sep + plain : plain
        applyTextChange(plainNext)
      })
    } else {
      showToast(formatStatsSummary(kind, stats))
    }
  }
}

function insertFormatting(fmt) {
  if (state.readOnly) return
  elSourceEditor.focus()
  const start = elSourceEditor.selectionStart
  const end = elSourceEditor.selectionEnd
  const selected = state.text.slice(start, end)
  let replacement = ''
  let caretOffset = 0

  switch (fmt) {
    case 'h2':
      replacement = `## ${selected || 'Heading'}`
      caretOffset = replacement.length
      break
    case 'h3':
      replacement = `### ${selected || 'Subheading'}`
      caretOffset = replacement.length
      break
    case 'bold':
      replacement = `**${selected || 'bold'}**`
      caretOffset = selected ? replacement.length : 6
      break
    case 'code':
      replacement = `\`${selected || 'code'}\``
      caretOffset = selected ? replacement.length : 5
      break
    case 'codeblock':
      replacement = `\`\`\`\n${selected || ''}\n\`\`\``
      caretOffset = 4 + selected.length
      break
    case 'table':
      replacement = `| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |`
      caretOffset = replacement.length
      break
    case 'task':
      replacement = `- [ ] ${selected || 'Task item'}`
      caretOffset = replacement.length
      break
    case 'hr':
      replacement = `\n---\n`
      caretOffset = replacement.length
      break
    default:
      return
  }

  const nextText = state.text.slice(0, start) + replacement + state.text.slice(end)
  applyTextChange(nextText)
  elSourceEditor.setSelectionRange(start + caretOffset, start + caretOffset)
}

function toggleTaskAtLine(lineIdx, checked) {
  if (state.readOnly) return
  const lines = state.text.replace(/\r\n?/g, '\n').split('\n')
  if (lineIdx < 0 || lineIdx >= lines.length) return
  lines[lineIdx] = lines[lineIdx].replace(
    /^(\s*(?:[-*+]|\d+\.)\s+)\[[ xX]\]/,
    `$1[${checked ? 'x' : ' '}]`
  )
  applyTextChange(lines.join('\n'))
}

function wireEvents() {
  btnViewPreview.addEventListener('click', () => setView('preview'))
  btnViewSplit.addEventListener('click', () => setView('split'))
  btnViewSource.addEventListener('click', () => setView('source'))

  btnSmartPaste.addEventListener('click', () => {
    state.smartPaste = !state.smartPaste
    updateSmartPasteUI()
    persistViewState()
  })

  btnOutline.addEventListener('click', () => {
    state.showOutline = !state.showOutline
    renderOutline()
    persistViewState()
  })

  btnUndo.addEventListener('click', undo)
  btnRedo.addEventListener('click', redo)

  btnFormatTables.addEventListener('click', () => {
    const { text, tableCount } = formatMarkdownTables(state.text)
    if (text !== state.text) {
      applyTextChange(text)
    }
    showToast(S.tablesFormatted(tableCount))
  })

  btnCopyAll.addEventListener('click', async () => {
    const ok = await copyToClipboard(state.text)
    if (ok) showToast(`${S.copyMd} — ${S.copied}`)
  })

  btnExportMd.addEventListener('click', async () => {
    if (window.orca && window.orca.files && typeof window.orca.files.saveAs === 'function') {
      try {
        const bytes = new TextEncoder().encode(state.text)
        await window.orca.files.saveAs({
          suggestedName: 'clip-note.md',
          mimeType: 'text/markdown',
          data: bytes.buffer
        })
        return
      } catch {
        // Ignore cancel or unsupported surface
        return
      }
    }
    await copyToClipboard(state.text)
    showToast(S.copied)
  })

  elFormatBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fmt]')
    if (btn) insertFormatting(btn.dataset.fmt)
  })

  // Source textarea edits with race-free debounced undo snapshots
  elSourceEditor.addEventListener('input', () => {
    if (preTypingSnapshot === null) {
      preTypingSnapshot = state.text
    }
    clearTimeout(typingTimer)
    const val = elSourceEditor.value
    applyTextChange(val, { recordUndo: false, syncSource: false })
    typingTimer = setTimeout(() => {
      flushPendingTypingUndo()
    }, 600)
  })

  elSourceEditor.addEventListener('blur', () => {
    flushPendingTypingUndo()
  })

  elPreviewPane.addEventListener('scroll', persistViewState, { passive: true })
  elSourceEditor.addEventListener('scroll', persistViewState, { passive: true })

  // Track Shift key for Cmd/Ctrl+Shift+V plain paste & custom editor shortcuts
  let shiftHeldOnPaste = false
  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'v') {
      shiftHeldOnPaste = e.shiftKey
    }
    if (mod && e.key === '\\') {
      e.preventDefault()
      const order = ['preview', 'split', 'source']
      setView(order[(order.indexOf(state.view) + 1) % order.length])
      return
    }
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
      return
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      redo()
    }
  })

  // Tab indentation in source textarea
  elSourceEditor.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Tab' && !state.readOnly && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      const start = elSourceEditor.selectionStart
      const end = elSourceEditor.selectionEnd
      const next = state.text.slice(0, start) + '  ' + state.text.slice(end)
      applyTextChange(next)
      elSourceEditor.setSelectionRange(start + 2, start + 2)
    }
  })

  // Paste handling in Source textarea
  elSourceEditor.addEventListener('paste', (e) => {
    const forcePlain = shiftHeldOnPaste
    shiftHeldOnPaste = false
    handleSmartPasteEvent(e, { target: 'source', forcePlain })
  })

  // Paste handling in Preview mode (anywhere outside textarea/inputs)
  window.addEventListener('paste', (e) => {
    const active = document.activeElement
    if (active === elSourceEditor || (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA'))) {
      return
    }
    const forcePlain = shiftHeldOnPaste
    shiftHeldOnPaste = false
    handleSmartPasteEvent(e, { target: 'preview', forcePlain })
  })

  // Interactive preview clicks (section copy, table MD/CSV copy, code copy, checkboxes, links)
  elPreviewContent.addEventListener('click', async (e) => {
    const link = e.target.closest('a[data-external-url]')
    if (link) {
      e.preventDefault()
      const url = link.dataset.externalUrl
      if (url && window.orca && window.orca.shell && typeof window.orca.shell.openExternal === 'function') {
        try {
          await window.orca.shell.openExternal(url)
        } catch {
          // User cancelled or blocked
        }
      }
      return
    }

    const actionBtn = e.target.closest('[data-action]')
    if (!actionBtn) return
    const action = actionBtn.dataset.action

    if (action === 'copy-table-md') {
      const tbl = state.rendered.tables[Number(actionBtn.dataset.tableIdx)]
      if (tbl && (await copyToClipboard(tbl.markdown))) {
        flashButtonCopied(actionBtn)
      }
    } else if (action === 'copy-table-csv') {
      const tbl = state.rendered.tables[Number(actionBtn.dataset.tableIdx)]
      if (tbl && (await copyToClipboard(tbl.csv))) {
        flashButtonCopied(actionBtn)
      }
    } else if (action === 'copy-code') {
      const cb = state.rendered.codeBlocks[Number(actionBtn.dataset.codeIdx)]
      if (cb && (await copyToClipboard(cb.code))) {
        flashButtonCopied(actionBtn)
      }
    } else if (action === 'copy-section') {
      const line = Number(actionBtn.dataset.headingLine)
      const level = Number(actionBtn.dataset.headingLevel)
      const sec = extractSectionMarkdown(state.text, line, level)
      if (sec && (await copyToClipboard(sec))) {
        flashButtonCopied(actionBtn)
      }
    }
  })

  elPreviewContent.addEventListener('change', (e) => {
    const box = e.target.closest('input.cn-task-box')
    if (!box) return
    const lineIdx = Number(box.dataset.taskLine)
    toggleTaskAtLine(lineIdx, box.checked)
  })
}

function flashButtonCopied(btn) {
  const prev = btn.textContent
  btn.textContent = `✓ ${S.copied}`
  setTimeout(() => {
    btn.textContent = prev
  }, 1200)
}

async function loadSettings() {
  try {
    if (window.orca && window.orca.settings && typeof window.orca.settings.get === 'function') {
      const all = await window.orca.settings.get()
      if (all && typeof all === 'object') {
        state.settings = { ...state.settings, ...all }
        return
      }
    }
    if (window.orca && window.orca.host && window.orca.host.has('settings.get')) {
      const res = await window.orca.host.call('settings.get', {})
      if (res && res.settings) {
        state.settings = { ...state.settings, ...res.settings }
      }
    }
  } catch {
    // Use defaults
  }
}

async function boot() {
  initStaticLabels()
  const toolbar = document.querySelector('.ed-toolbar')
  toolbar.inert = true
  elPreviewContent.textContent = S.loading

  if (window.orca && window.orca.document && typeof window.orca.document.session === 'function') {
    let session
    try {
      session = await window.orca.document.session({
        debounceMs: 220,
        merge: (base, outside, mine) => mergeMarkdownDocuments(base, outside, mine)
      })
    } catch {
      elPreviewContent.setAttribute('role', 'alert')
      elPreviewContent.textContent = S.openError
      return
    }
    // Re-resolve locale now that Orca's hello envelope (with orca.locale) has definitely arrived
    S = createStrings()
    initStaticLabels()

    await loadSettings()
    if (window.orca.settings && typeof window.orca.settings.onDidChange === 'function') {
      window.orca.settings.onDidChange(() => {
        void loadSettings()
      })
    }

    state.session = session
    state.readOnly = Boolean(session.readOnly)
    state.text = typeof session.value === 'string' ? session.value : ''
    elSourceEditor.value = state.text

    const savedView =
      typeof window.orca.document.getViewState === 'function'
        ? window.orca.document.getViewState()
        : null
    if (savedView && typeof savedView === 'object') {
      if (typeof savedView.showOutline === 'boolean') state.showOutline = savedView.showOutline
      if (typeof savedView.smartPaste === 'boolean') state.smartPaste = savedView.smartPaste
    }
    updateSmartPasteUI()
    setView((savedView && savedView.view) || state.settings.defaultEditorView || 'preview', {
      persist: false
    })

    if (savedView && typeof savedView === 'object') {
      requestAnimationFrame(() => {
        if (typeof savedView.previewScrollTop === 'number') {
          elPreviewPane.scrollTop = savedView.previewScrollTop
        }
        if (typeof savedView.sourceScrollTop === 'number') {
          elSourceEditor.scrollTop = savedView.sourceScrollTop
        }
      })
    }

    session.onReplace((nextVal) => {
      flushPendingTypingUndo()
      const nextStr = typeof nextVal === 'string' ? nextVal : ''
      state.text = nextStr
      elSourceEditor.value = nextStr
      renderAll()
    })
  } else {
    await loadSettings()
    S = createStrings()
    initStaticLabels()
    updateSmartPasteUI()
    setView(state.settings.defaultEditorView || 'preview', { persist: false })
  }
  toolbar.inert = false
  wireEvents()
}

boot()
