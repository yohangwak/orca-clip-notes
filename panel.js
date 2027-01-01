import { createStrings } from './lib/i18n.js'
import { convertClipboardToMarkdown } from './lib/html-to-md.js'
import { renderMarkdown } from './lib/md-render.js'
import {
  deriveTitleFromMarkdown,
  extractSectionMarkdown,
  buildAppendSeparator,
  getMarkdownStats
} from './lib/md-utils.js'
import { createClipStore, createOrcaHostStorageAdapter } from './lib/clip-store.js'

let S = createStrings()
let store = null

const EDIT_SAVE_DEBOUNCE_MS = 400
const pendingEditTimers = new Map() // clipId -> timerId

const state = {
  clips: [],
  appendMode: false,
  filter: 'all', // 'all' | 'pinned' | 'tag:<name>'
  query: '',
  editingId: null,
  expandedIds: new Set(),
  armedDeleteId: null,
  renderedMap: new Map(), // clipId -> { tables, codeBlocks }
  settings: {
    appendSeparator: 'hr',
    recoverHeaderlessTables: true,
    convertTsvToTable: true,
    stripChatChrome: true
  }
}

const elTitle = document.getElementById('pn-title')
const elCount = document.getElementById('pn-count')
const btnAppendMode = document.getElementById('btn-append-mode')
const btnNewClip = document.getElementById('btn-new-clip')
const btnExportAll = document.getElementById('btn-export-all')
const elPasteZone = document.getElementById('paste-zone')
const elPasteZoneLabel = document.getElementById('paste-zone-label')
const elSearch = document.getElementById('search-input')
const elFilterBar = document.getElementById('filter-bar')
const elList = document.getElementById('clip-list')
const elEmpty = document.getElementById('pn-empty')

const elToast = document.getElementById('toast')
const elToastText = document.getElementById('toast-text')
const elToastAction = document.getElementById('toast-action')
let toastTimer = null

function initStaticLabels() {
  elTitle.textContent = S.panelTitle
  btnNewClip.textContent = `+ ${S.newClip}`
  btnExportAll.textContent = S.exportMd
  btnExportAll.title = S.exportAll
  elPasteZoneLabel.textContent = S.pasteHereBox
  elSearch.placeholder = S.searchPlaceholder
  elCount.textContent = S.loading
  elSearch.setAttribute('aria-label', S.searchPlaceholder)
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

function uid() {
  return `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

function formatTime(ts) {
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function ensureStore() {
  if (!store) {
    store = createClipStore({
      hostStorage: createOrcaHostStorageAdapter(),
      localFallback: typeof localStorage !== 'undefined' ? localStorage : null
    })
  }
  return store
}

async function persistClip(clip) {
  const res = await ensureStore().saveClip(clip, state.clips)
  if (!res.ok) {
    showToast(S.storageError, null, null, 4500)
  }
  return res.ok
}

async function persistIndexOnly() {
  const res = await ensureStore().saveIndexOnly(state.clips)
  if (!res.ok) {
    showToast(S.storageError, null, null, 4500)
  }
  return res.ok
}

async function persistDelete(id) {
  const res = await ensureStore().deleteClip(id, state.clips)
  if (!res.ok) {
    showToast(S.storageError, null, null, 4500)
  }
  return res.ok
}

function scheduleDebouncedClipSave(clip) {
  const existing = pendingEditTimers.get(clip.id)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    pendingEditTimers.delete(clip.id)
    void persistClip(clip)
  }, EDIT_SAVE_DEBOUNCE_MS)
  pendingEditTimers.set(clip.id, timer)
}

async function flushDebouncedClipSave(clipId) {
  const existing = pendingEditTimers.get(clipId)
  if (existing) {
    clearTimeout(existing)
    pendingEditTimers.delete(clipId)
    const clip = state.clips.find((c) => c.id === clipId)
    if (clip) await persistClip(clip)
  }
}

function flushAllDebouncedSaves() {
  for (const [clipId, timer] of pendingEditTimers.entries()) {
    clearTimeout(timer)
    pendingEditTimers.delete(clipId)
    const clip = state.clips.find((c) => c.id === clipId)
    if (clip) void persistClip(clip)
  }
}

async function loadClips() {
  const res = await ensureStore().load()
  state.clips = res.clips || []
  if (res.error) {
    showToast(S.storageError, null, null, 4500)
  }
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

function updateAppendButton() {
  btnAppendMode.textContent = state.appendMode ? `↳ ${S.appendModeOn}` : S.appendModeOff
  btnAppendMode.setAttribute('aria-pressed', String(state.appendMode))
  btnAppendMode.classList.toggle('active', state.appendMode)
  btnAppendMode.classList.toggle('success', state.appendMode)
}

function allTags() {
  const counts = new Map()
  for (const c of state.clips) {
    for (const t of c.tags || []) {
      counts.set(t, (counts.get(t) || 0) + 1)
    }
  }
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
}

function filteredClips() {
  const q = state.query.trim().toLowerCase()
  const list = state.clips.filter((c) => {
    if (state.filter === 'pinned' && !c.pinned) return false
    if (state.filter.startsWith('tag:')) {
      const tag = state.filter.slice(4)
      if (!(c.tags || []).includes(tag)) return false
    }
    if (q) {
      const hay = `${c.title || ''}\n${c.markdown || ''}\n${(c.tags || []).map((t) => `#${t}`).join(' ')}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  return list.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  })
}

function renderFilters() {
  elFilterBar.innerHTML = ''
  const pills = [
    { id: 'all', label: S.filterAll },
    { id: 'pinned', label: `★ ${S.filterPinned}` }
  ]
  for (const [tag, count] of allTags()) {
    pills.push({ id: `tag:${tag}`, label: `#${tag} (${count})` })
  }

  for (const p of pills) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `pn-filter-pill${state.filter === p.id ? ' active' : ''}`
    btn.textContent = p.label
    btn.title = p.label
    btn.setAttribute('aria-pressed', String(state.filter === p.id))
    btn.addEventListener('click', () => {
      state.filter = p.id
      render()
      elFilterBar.querySelector('.active')?.focus()
    })
    elFilterBar.appendChild(btn)
  }
}

function findCard(id) {
  return elList.querySelector('[data-clip-id="' + CSS.escape(id) + '"]')
}

function render() {
  elCount.textContent = S.footerClips(state.clips.length)
  updateAppendButton()
  renderFilters()

  const items = filteredClips()
  const isEmpty = items.length === 0
  if (isEmpty) {
    const filtered = state.clips.length > 0
    document.getElementById('pn-empty-title').textContent = filtered ? S.noMatches : S.panelEmptyTitle
    document.getElementById('pn-empty-desc').textContent = filtered ? S.changeFilter : S.panelEmptyDesc
  }
  elList.classList.toggle('hidden', isEmpty)
  elEmpty.classList.toggle('hidden', !isEmpty)
  elList.innerHTML = ''
  state.renderedMap.clear()

  for (const clip of items) {
    const isEditing = state.editingId === clip.id
    const isExpanded = state.expandedIds.has(clip.id) || (clip.markdown || '').length < 480
    const stats = getMarkdownStats(clip.markdown || '')

    const card = document.createElement('article')
    card.className = `pn-card${clip.pinned ? ' pinned' : ''}`
    card.dataset.clipId = clip.id

    // Card header
    const head = document.createElement('div')
    head.className = 'pn-card-head'

    const meta = document.createElement('div')
    meta.className = 'pn-card-meta'

    const canToggle = !isEditing && (clip.markdown || '').length >= 480
    const titleEl = document.createElement(canToggle ? 'button' : 'div')
    titleEl.className = 'pn-card-title'
    titleEl.textContent = clip.title || deriveTitleFromMarkdown(clip.markdown, S.untitledClip)
    titleEl.title = titleEl.textContent
    if (canToggle) {
      titleEl.type = 'button'
      titleEl.setAttribute('aria-expanded', String(isExpanded))
      titleEl.addEventListener('click', () => toggleExpanded('.pn-card-title'))
    }

    function toggleExpanded(selector, preventScroll = false) {
      if (isExpanded) state.expandedIds.delete(clip.id)
      else state.expandedIds.add(clip.id)
      render()
      findCard(clip.id)?.querySelector(selector)?.focus({ preventScroll })
    }

    const sub = document.createElement('div')
    sub.className = 'pn-card-sub'
    const parts = [formatTime(clip.updatedAt || clip.createdAt)]
    if (stats.tables > 0) parts.push(S.footerTables(stats.tables))
    parts.push(S.footerLines(stats.lines))
    sub.textContent = parts.join(' · ')

    meta.appendChild(titleEl)
    meta.appendChild(sub)

    const actions = document.createElement('div')
    actions.className = 'pn-card-actions'

    const btnPin = document.createElement('button')
    btnPin.type = 'button'
    btnPin.className = `pn-icon-btn${clip.pinned ? ' active' : ''}`
    btnPin.textContent = clip.pinned ? '★' : '☆'
    btnPin.title = clip.pinned ? S.unpin : S.pin
    btnPin.setAttribute('aria-label', btnPin.title)
    btnPin.addEventListener('click', async () => {
      clip.pinned = !clip.pinned
      await persistIndexOnly()
      render()
      findCard(clip.id)?.querySelector('.pn-card-head button.pn-icon-btn')?.focus()
    })

    const btnCopy = document.createElement('button')
    btnCopy.type = 'button'
    btnCopy.className = 'pn-icon-btn'
    btnCopy.textContent = S.copyMd
    btnCopy.addEventListener('click', async () => {
      if (await copyToClipboard(clip.markdown || '')) {
        showToast(`${S.copyMd} — ${S.copied}`)
      }
    })

    const btnEdit = document.createElement('button')
    btnEdit.type = 'button'
    btnEdit.className = `pn-icon-btn${isEditing ? ' active' : ''}`
    btnEdit.classList.add('pn-edit')
    btnEdit.textContent = isEditing ? S.done : S.edit
    btnEdit.addEventListener('click', async () => {
      if (isEditing) {
        state.editingId = null
        await flushDebouncedClipSave(clip.id)
      } else {
        if (state.editingId) {
          await flushDebouncedClipSave(state.editingId)
        }
        state.editingId = clip.id
        state.expandedIds.add(clip.id)
      }
      render()
      findCard(clip.id)?.querySelector(isEditing ? '.pn-edit' : '.pn-card-editor')?.focus()
    })

    const btnDel = document.createElement('button')
    btnDel.type = 'button'
    const armed = state.armedDeleteId === clip.id
    btnDel.className = `pn-icon-btn${armed ? ' danger-arm' : ''}`
    btnDel.textContent = armed ? '?' : '✕'
    btnDel.title = armed ? S.confirmDelete : S.delete
    btnDel.setAttribute('aria-label', btnDel.title)
    btnDel.addEventListener('click', async () => {
      if (state.armedDeleteId !== clip.id) {
        state.armedDeleteId = clip.id
        render()
        findCard(clip.id)?.querySelector('.danger-arm')?.focus()
        setTimeout(() => {
          if (state.armedDeleteId === clip.id) {
            state.armedDeleteId = null
            render()
          }
        }, 3000)
        return
      }
      const deletedSnapshot = { ...clip, tags: [...(clip.tags || [])] }
      const pendingTimer = pendingEditTimers.get(clip.id)
      if (pendingTimer) {
        clearTimeout(pendingTimer)
        pendingEditTimers.delete(clip.id)
      }
      state.clips = state.clips.filter((c) => c.id !== clip.id)
      state.armedDeleteId = null
      if (state.editingId === clip.id) state.editingId = null
      await persistDelete(clip.id)
      render()

      showToast(
        S.clipDeleted,
        S.undoAction,
        async () => {
          state.clips.unshift(deletedSnapshot)
          state.expandedIds.add(deletedSnapshot.id)
          await persistClip(deletedSnapshot)
          render()
        },
        5000
      )
    })

    actions.append(btnPin, btnCopy, btnEdit, btnDel)
    head.append(meta, actions)
    card.appendChild(head)

    // Card body
    const body = document.createElement('div')
    body.className = `pn-card-body${!isEditing && !isExpanded ? ' collapsed' : ''}`

    if (isEditing) {
      const ta = document.createElement('textarea')
      ta.className = 'pn-card-editor'
      ta.setAttribute('aria-label', S.edit)
      ta.value = clip.markdown || ''
      ta.spellcheck = false
      ta.addEventListener('input', () => {
        clip.markdown = ta.value
        clip.title = deriveTitleFromMarkdown(ta.value, S.untitledClip)
        clip.updatedAt = Date.now()
        titleEl.textContent = clip.title
        scheduleDebouncedClipSave(clip)
      })
      ta.addEventListener('blur', () => {
        void flushDebouncedClipSave(clip.id)
      })
      ta.addEventListener('paste', (e) => {
        handleTextareaSmartPaste(e, ta, clip, titleEl)
      })
      body.appendChild(ta)
    } else {
      const rendered = renderMarkdown(clip.markdown || '', S)
      state.renderedMap.set(clip.id, rendered)
      const mdWrap = document.createElement('div')
      mdWrap.className = 'cn-md'
      mdWrap.innerHTML = rendered.html
      wirePreviewInteractions(mdWrap, clip, rendered)
      body.appendChild(mdWrap)
    }
    card.appendChild(body)

    // Card footer (tags + expand + export)
    const foot = document.createElement('div')
    foot.className = 'pn-card-foot'

    const tagsWrap = document.createElement('div')
    tagsWrap.className = 'pn-tags'
    for (const tag of clip.tags || []) {
      const pill = document.createElement('span')
      pill.className = 'pn-tag'
      pill.textContent = `#${tag}`
      const rm = document.createElement('button')
      rm.type = 'button'
      rm.className = 'pn-tag-rm'
      rm.setAttribute('aria-label', S.delete + ' #' + tag)
      rm.textContent = '×'
      rm.addEventListener('click', async () => {
        clip.tags = (clip.tags || []).filter((t) => t !== tag)
        await persistIndexOnly()
        render()
      })
      pill.appendChild(rm)
      tagsWrap.appendChild(pill)
    }

    const tagInput = document.createElement('input')
    tagInput.type = 'text'
    tagInput.className = 'pn-tag-input'
    tagInput.placeholder = S.addTagPlaceholder
    tagInput.addEventListener('keydown', async (e) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Enter') {
        e.preventDefault()
        const raw = tagInput.value.trim().replace(/^#/, '').replace(/\s+/g, '-')
        if (!raw) return
        clip.tags = Array.from(new Set([...(clip.tags || []), raw]))
        tagInput.value = ''
        await persistIndexOnly()
        render()
      }
    })
    tagsWrap.appendChild(tagInput)

    const footRight = document.createElement('div')
    footRight.className = 'pn-card-actions'

    if (canToggle) {
      const btnToggle = document.createElement('button')
      btnToggle.type = 'button'
      btnToggle.className = 'pn-icon-btn'
      btnToggle.textContent = isExpanded ? '▲' : '▼'
      btnToggle.setAttribute('aria-label', isExpanded ? S.collapse : S.expand)
      btnToggle.setAttribute('aria-expanded', String(isExpanded))
      btnToggle.addEventListener('click', (event) => {
        // Keep the newly revealed text in view on pointer expansion.
        toggleExpanded('.pn-card-foot [aria-expanded]', !isExpanded && event.detail > 0)
      })
      footRight.appendChild(btnToggle)
    }

    const btnSaveOne = document.createElement('button')
    btnSaveOne.type = 'button'
    btnSaveOne.className = 'pn-icon-btn'
    btnSaveOne.textContent = '.md'
    btnSaveOne.title = S.exportMd
    btnSaveOne.addEventListener('click', () => exportMarkdown(clip.markdown || '', `${slugName(clip.title)}.md`))
    footRight.appendChild(btnSaveOne)

    foot.append(tagsWrap, footRight)
    card.appendChild(foot)

    elList.appendChild(card)
  }
}

function slugName(title) {
  return (
    String(title || 'clip')
      .toLowerCase()
      .replace(/[^a-z0-9가-힣_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 42) || 'clip'
  )
}

function wirePreviewInteractions(container, clip, rendered) {
  container.addEventListener('click', async (e) => {
    const link = e.target.closest('a[data-external-url]')
    if (link) {
      e.preventDefault()
      const url = link.dataset.externalUrl
      if (url && window.orca && window.orca.shell && typeof window.orca.shell.openExternal === 'function') {
        try {
          await window.orca.shell.openExternal(url)
        } catch {
          // Ignore
        }
      }
      return
    }

    const btn = e.target.closest('[data-action]')
    if (!btn) return
    const action = btn.dataset.action
    if (action === 'copy-table-md') {
      const t = rendered.tables[Number(btn.dataset.tableIdx)]
      if (t && (await copyToClipboard(t.markdown))) showToast(`${S.copyMd} — ${S.copied}`)
    } else if (action === 'copy-table-csv') {
      const t = rendered.tables[Number(btn.dataset.tableIdx)]
      if (t && (await copyToClipboard(t.csv))) showToast(`${S.copyCsv} — ${S.copied}`)
    } else if (action === 'copy-code') {
      const cb = rendered.codeBlocks[Number(btn.dataset.codeIdx)]
      if (cb && (await copyToClipboard(cb.code))) showToast(S.copied)
    } else if (action === 'copy-section') {
      const sec = extractSectionMarkdown(clip.markdown || '', Number(btn.dataset.headingLine), Number(btn.dataset.headingLevel))
      if (sec && (await copyToClipboard(sec))) showToast(`${S.copySection} — ${S.copied}`)
    }
  })

  container.addEventListener('change', async (e) => {
    const box = e.target.closest('input.cn-task-box')
    if (!box) return
    const lineIdx = Number(box.dataset.taskLine)
    const lines = (clip.markdown || '').replace(/\r\n?/g, '\n').split('\n')
    if (lineIdx < 0 || lineIdx >= lines.length) return
    lines[lineIdx] = lines[lineIdx].replace(/^(\s*(?:[-*+]|\d+\.)\s+)\[[ xX]\]/, `$1[${box.checked ? 'x' : ' '}]`)
    clip.markdown = lines.join('\n')
    clip.updatedAt = Date.now()
    await persistClip(clip)
    render()
  })
}

let shiftHeldOnPaste = false

function handleTextareaSmartPaste(event, ta, clip, titleEl) {
  const dt = event.clipboardData
  if (!dt) return
  const html = dt.getData('text/html') || ''
  const plain = dt.getData('text/plain') || ''
  if (!html && !plain) return

  const forcePlain = shiftHeldOnPaste
  shiftHeldOnPaste = false

  event.preventDefault()
  let inserted = plain
  if (!forcePlain) {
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
  }

  const start = ta.selectionStart
  const end = ta.selectionEnd
  const before = ta.value
  const next = before.slice(0, start) + inserted + before.slice(end)
  ta.value = next
  ta.setSelectionRange(start + inserted.length, start + inserted.length)
  clip.markdown = next
  clip.title = deriveTitleFromMarkdown(next, S.untitledClip)
  clip.updatedAt = Date.now()
  if (titleEl) titleEl.textContent = clip.title
  scheduleDebouncedClipSave(clip)
}

async function handleGlobalPaste(event) {
  const active = document.activeElement
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
    return
  }
  const dt = event.clipboardData
  if (!dt) return
  const html = dt.getData('text/html') || ''
  const plain = dt.getData('text/plain') || ''
  if (!html && !plain) return

  const forcePlain = shiftHeldOnPaste
  shiftHeldOnPaste = false

  event.preventDefault()

  let md = plain
  let kind = 'plain'
  let stats = { tables: 0, headings: 0, codeBlocks: 0, inlineCode: 0, lists: 0 }
  if (!forcePlain) {
    const converted = convertClipboardToMarkdown({
      html,
      plain,
      options: {
        recoverHeaderlessTables: state.settings.recoverHeaderlessTables,
        convertTsvToTable: state.settings.convertTsvToTable,
        stripChatChrome: state.settings.stripChatChrome
      }
    })
    md = converted.markdown
    kind = converted.kind
    stats = converted.stats
  }

  const now = Date.now()
  if (!md.trim()) return

  if (state.appendMode && state.clips.length > 0) {
    const target = [...state.clips].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))[0]
    const prevMd = target.markdown || ''
    const sep = prevMd.trim() ? buildAppendSeparator(state.settings.appendSeparator) : ''
    target.markdown = prevMd.trim() ? prevMd.trimEnd() + sep + md : md
    target.updatedAt = now
    state.expandedIds.add(target.id)
    await persistClip(target)
    if (!filteredClips().includes(target)) clearFilters()
    render()
    findCard(target.id)?.scrollIntoView({ block: 'nearest' })

    showToast(
      S.pasteAppended,
      !forcePlain && (kind === 'html' || kind === 'tsv') && plain && md !== plain ? S.switchToPlain : null,
      async () => {
        target.markdown = prevMd.trim() ? prevMd.trimEnd() + sep + plain : plain
        target.updatedAt = Date.now()
        await persistClip(target)
        render()
      }
    )
    return
  }

  const clip = {
    id: uid(),
    title: deriveTitleFromMarkdown(md, S.untitledClip),
    markdown: md,
    tags: [],
    pinned: false,
    createdAt: now,
    updatedAt: now
  }
  clearFilters()
  state.clips.unshift(clip)
  state.expandedIds.add(clip.id)
  await persistClip(clip)
  render()
  findCard(clip.id)?.scrollIntoView({ block: 'nearest' })

  showToast(
    `${S.clipSaved}${stats.tables ? ` (${S.statTables(stats.tables)})` : ''}`,
    !forcePlain && (kind === 'html' || kind === 'tsv') && plain && md !== plain ? S.switchToPlain : null,
    async () => {
      clip.markdown = plain
      clip.title = deriveTitleFromMarkdown(plain, S.untitledClip)
      clip.updatedAt = Date.now()
      await persistClip(clip)
      render()
    }
  )
}

async function exportMarkdown(text, filename) {
  if (window.orca && window.orca.files && typeof window.orca.files.saveAs === 'function') {
    try {
      const bytes = new TextEncoder().encode(text)
      await window.orca.files.saveAs({
        suggestedName: filename,
        mimeType: 'text/markdown',
        data: bytes.buffer
      })
      return
    } catch {
      return
    }
  }
  if (await copyToClipboard(text)) {
    showToast(S.copied)
  }
}

function clearFilters() {
  state.filter = 'all'
  state.query = ''
  elSearch.value = ''
}

function wireEvents() {
  btnAppendMode.addEventListener('click', () => {
    state.appendMode = !state.appendMode
    updateAppendButton()
  })

  btnNewClip.addEventListener('click', async () => {
    const now = Date.now()
    const clip = {
      id: uid(),
      title: S.untitledClip,
      markdown: '',
      tags: [],
      pinned: false,
      createdAt: now,
      updatedAt: now
    }
    clearFilters()
    state.clips.unshift(clip)
    state.editingId = clip.id
    state.expandedIds.add(clip.id)
    await persistClip(clip)
    render()
    findCard(clip.id)?.querySelector('.pn-card-editor')?.focus()
  })

  btnExportAll.addEventListener('click', () => {
    const combined = filteredClips()
      .map((c) => c.markdown || '')
      .filter(Boolean)
      .join('\n\n---\n\n')
    if (combined) exportMarkdown(combined, 'clip-notes-export.md')
  })

  elPasteZone.addEventListener('click', () => {
    elPasteZone.focus()
  })

  elSearch.addEventListener('input', () => {
    state.query = elSearch.value
    render()
  })

  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'v') {
      shiftHeldOnPaste = e.shiftKey
    }
  })

  window.addEventListener('paste', handleGlobalPaste)
  window.addEventListener('pagehide', flushAllDebouncedSaves)
}

async function boot() {
  initStaticLabels()
  document.querySelector('.pn-header').inert = true
  // Waiting on host settings/storage ensures Orca's hello message (with orca.locale) has arrived
  await loadSettings()
  S = createStrings()
  initStaticLabels()

  if (window.orca && window.orca.settings && typeof window.orca.settings.onDidChange === 'function') {
    window.orca.settings.onDidChange(() => {
      void loadSettings()
    })
  }

  await loadClips()
  render()
  document.querySelector('.pn-header').inert = false
  wireEvents()
}

boot()
