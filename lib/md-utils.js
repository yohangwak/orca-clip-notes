// Markdown utilities: outline extraction, table formatting, section/table copy, CSV conversion, stats.

/**
 * Split a Markdown pipe-table row into cell strings, respecting escaped pipes (\|) and inline code spans (`...`).
 */
export function splitTableRow(line) {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)

  const cells = []
  let current = ''
  let inCode = false
  let codeFenceLen = 0

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '\\' && !inCode && i + 1 < trimmed.length) {
      current += ch + trimmed[i + 1]
      i++
      continue
    }
    if (ch === '`') {
      let run = 1
      while (i + run < trimmed.length && trimmed[i + run] === '`') run++
      if (!inCode) {
        inCode = true
        codeFenceLen = run
      } else if (run === codeFenceLen) {
        inCode = false
        codeFenceLen = 0
      }
      current += '`'.repeat(run)
      i += run - 1
      continue
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

export function isTableSeparatorLine(line) {
  const trimmed = line.trim()
  if (!trimmed.includes('-')) return false
  const cells = splitTableRow(trimmed)
  if (cells.length === 0) return false
  return cells.every((c) => /^:?-{3,}:?$/.test(c.trim()))
}

export function parseAlignments(separatorLine) {
  return splitTableRow(separatorLine).map((cell) => {
    const c = cell.trim()
    const left = c.startsWith(':')
    const right = c.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    if (left) return 'left'
    return null
  })
}

/**
 * Approximate display width (CJK characters count as 2) for prettier Markdown table alignment.
 */
function displayWidth(str) {
  let w = 0
  for (const ch of str) {
    const cp = ch.codePointAt(0)
    if (
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6)
    ) {
      w += 2
    } else {
      w += 1
    }
  }
  return w
}

function padDisplay(str, targetWidth) {
  const pad = Math.max(0, targetWidth - displayWidth(str))
  return str + ' '.repeat(pad)
}

/**
 * Format all GFM pipe tables in a Markdown string (ignoring fenced code blocks).
 * Returns { text, tableCount }.
 */
export function formatMarkdownTables(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let tableCount = 0

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!inFence) {
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false
      }
      out.push(line)
      i++
      continue
    }

    if (
      !inFence &&
      i + 1 < lines.length &&
      line.includes('|') &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const header = splitTableRow(line)
      const aligns = parseAlignments(lines[i + 1])
      const rows = [header]
      let j = i + 2
      while (j < lines.length && lines[j].trim() !== '' && lines[j].includes('|')) {
        rows.push(splitTableRow(lines[j]))
        j++
      }

      const colCount = Math.max(aligns.length, ...rows.map((r) => r.length))
      const widths = new Array(colCount).fill(3)
      for (const row of rows) {
        for (let c = 0; c < colCount; c++) {
          widths[c] = Math.max(widths[c], Math.min(48, displayWidth(row[c] ?? '')))
        }
      }

      const fmtRow = (row) =>
        '| ' +
        Array.from({ length: colCount }, (_, c) => padDisplay(row[c] ?? '', widths[c])).join(' | ') +
        ' |'

      const sepRow =
        '| ' +
        Array.from({ length: colCount }, (_, c) => {
          const w = Math.max(3, widths[c])
          const al = aligns[c]
          if (al === 'center') return ':' + '-'.repeat(Math.max(1, w - 2)) + ':'
          if (al === 'right') return '-'.repeat(Math.max(2, w - 1)) + ':'
          if (al === 'left') return ':' + '-'.repeat(Math.max(2, w - 1))
          return '-'.repeat(w)
        }).join(' | ') +
        ' |'

      out.push(fmtRow(rows[0]))
      out.push(sepRow)
      for (let r = 1; r < rows.length; r++) {
        out.push(fmtRow(rows[r]))
      }
      tableCount++
      i = j
      continue
    }

    out.push(line)
    i++
  }

  return { text: out.join('\n'), tableCount }
}

/**
 * Extract headings outline from Markdown (ignoring fenced code blocks).
 */
export function extractOutline(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const headings = []
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!inFence) {
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false
      }
      continue
    }
    if (inFence) continue
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (m) {
      const level = m[1].length
      const rawText = m[2]
      const text = rawText
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim()
      headings.push({ index: headings.length, level, text, line: idx })
    }
  }
  return headings
}

/**
 * Extract the Markdown text belonging to a heading section (from that heading line until the next heading of same or higher level).
 */
export function extractSectionMarkdown(markdown, headingLine, level) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  if (headingLine < 0 || headingLine >= lines.length) return ''
  let end = lines.length
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0

  for (let i = headingLine + 1; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!inFence) {
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false
      }
      continue
    }
    if (inFence) continue
    const m = line.match(/^(#{1,6})\s+/)
    if (m && m[1].length <= level) {
      end = i
      break
    }
  }
  return lines.slice(headingLine, end).join('\n').trimEnd()
}

/**
 * Convert a parsed 2D table array (header + rows) to RFC 4180 CSV.
 */
export function tableToCsv(headerCells, bodyRows) {
  const stripMd = (s) =>
    String(s ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/\\\|/g, '|')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()

  const esc = (val) => {
    const clean = stripMd(val)
    if (/[",\n\r]/.test(clean)) {
      return '"' + clean.replace(/"/g, '""') + '"'
    }
    return clean
  }

  return [headerCells, ...bodyRows].map((row) => row.map(esc).join(',')).join('\n')
}

/**
 * Derive a clean clip title from Markdown content.
 */
export function deriveTitleFromMarkdown(markdown, fallback = 'Untitled Clip') {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n')
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line === '---' || line === '***') continue
    const h = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/)
    const candidate = (h ? h[1] : line)
      .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, '')
      .replace(/^>\s*(\[![A-Z]+\])?\s*/, '')
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()
    if (candidate) {
      return candidate.length > 72 ? candidate.slice(0, 71) + '…' : candidate
    }
  }
  return fallback
}

/**
 * Count document statistics.
 */
export function getMarkdownStats(markdown) {
  const text = String(markdown || '')
  const lines = text ? text.replace(/\r\n?/g, '\n').split('\n') : []
  let tables = 0
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(`{3,}|~{3,})/.test(lines[i])) {
      inFence = !inFence
      continue
    }
    if (!inFence && i + 1 < lines.length && lines[i].includes('|') && isTableSeparatorLine(lines[i + 1])) {
      tables++
    }
  }
  return {
    lines: lines.length,
    chars: text.length,
    tables
  }
}

/**
 * Build separator between appended clips.
 */
export function buildAppendSeparator(mode = 'hr', date = new Date()) {
  if (mode === 'blank') return '\n\n'
  if (mode === 'timestamp') {
    const pad = (n) => String(n).padStart(2, '0')
    const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    return `\n\n---\n\n#### ${stamp}\n\n`
  }
  return '\n\n---\n\n'
}

/**
 * Find the single changed span [start, end) in `base` that turns `base` into `target`.
 */
function findEditSpan(base, target) {
  const minLen = Math.min(base.length, target.length)
  let start = 0
  while (start < minLen && base.charCodeAt(start) === target.charCodeAt(start)) {
    start++
  }
  let baseEnd = base.length
  let targetEnd = target.length
  while (
    baseEnd > start &&
    targetEnd > start &&
    base.charCodeAt(baseEnd - 1) === target.charCodeAt(targetEnd - 1)
  ) {
    baseEnd--
    targetEnd--
  }
  return {
    start,
    end: baseEnd,
    replacement: target.slice(start, targetEnd)
  }
}

/**
 * Non-destructive 3-way merge for concurrent edits (e.g. an agent edits the file on disk while
 * the user appends clips in the editor). Preserves both edits whenever their changed spans are
 * disjoint; on true overlapping conflicts, falls back cleanly to the outside (agent/disk) version.
 */
export function mergeMarkdownDocuments(base, outside, mine) {
  const b = String(base ?? '')
  const o = String(outside ?? '')
  const m = String(mine ?? '')

  if (m === o) return m
  if (m === b) return o
  if (o === b) return m

  const oEdit = findEditSpan(b, o)
  const mEdit = findEditSpan(b, m)

  // Strictly disjoint spans (or one pure insertion at a non-overlapping boundary)
  if (oEdit.end <= mEdit.start && !(oEdit.start === oEdit.end && mEdit.start === mEdit.end && oEdit.start === mEdit.start)) {
    return (
      b.slice(0, oEdit.start) +
      oEdit.replacement +
      b.slice(oEdit.end, mEdit.start) +
      mEdit.replacement +
      b.slice(mEdit.end)
    )
  }
  if (mEdit.end <= oEdit.start && !(oEdit.start === oEdit.end && mEdit.start === mEdit.end && oEdit.start === mEdit.start)) {
    return (
      b.slice(0, mEdit.start) +
      mEdit.replacement +
      b.slice(mEdit.end, oEdit.start) +
      oEdit.replacement +
      b.slice(oEdit.end)
    )
  }

  // Both appended cleanly at the end of base: keep outside first, then user's appended text
  if (
    oEdit.start === b.length &&
    oEdit.end === b.length &&
    mEdit.start === b.length &&
    mEdit.end === b.length
  ) {
    return o + mEdit.replacement
  }

  // Overlapping conflict on the same text: outside wins cleanly without corruption
  return o
}
