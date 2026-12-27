// Safe, zero-dependency GFM Markdown -> HTML renderer matched to Orca Native Chat UI styling.
// Includes interactive metadata for section copy, table MD/CSV copy, code block copy, and clickable checklists.

import { splitTableRow, isTableSeparatorLine, parseAlignments, tableToCsv } from './md-utils.js'

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeUrl(url) {
  const trimmed = String(url || '').trim()
  if (!trimmed) return ''
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed
  return ''
}

function sanitizeImageUrl(url) {
  const trimmed = String(url || '').trim()
  if (/^(https?:|data:image\/(png|jpe?g|gif|webp|avif);base64,)/i.test(trimmed)) return trimmed
  return ''
}

/**
 * Render inline Markdown (code spans, links, images, bold, italic, strike, inline math, safe <br>).
 */
export function renderInline(raw, { allowBr = false } = {}) {
  const placeholders = []
  const hold = (html) => {
    const idx = placeholders.length
    placeholders.push(html)
    return `\u0000P${idx}\u0000`
  }

  let text = String(raw ?? '')

  // 1. Protect escaped pipes inside tables & escaped punctuation
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, (_, ch) => hold(escapeHtml(ch)))

  // 2. Inline code spans (supports multi-backtick spans)
  text = text.replace(/(`+)([\s\S]*?)\1/g, (full, fence, inner) => {
    let content = inner
    if (content.startsWith(' ') && content.endsWith(' ') && content.trim() !== '') {
      content = content.slice(1, -1)
    }
    return hold(`<code class="cn-inline-code">${escapeHtml(content)}</code>`)
  })

  // 3. Inline math $...$ (non-empty, no space immediately inside $)
  text = text.replace(/(?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g, (_, expr) => {
    return hold(`<code class="cn-math-inline">${escapeHtml(expr)}</code>`)
  })

  // 4. Safe <br> tags (especially in table cells)
  if (allowBr) {
    text = text.replace(/<br\s*\/?>/gi, () => hold('<br>'))
  }

  // 5. Images ![alt](url)
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, url, title) => {
    const safe = sanitizeImageUrl(url)
    if (!safe) return hold(escapeHtml(alt || url))
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
    return hold(`<img class="cn-img" src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}"${titleAttr} loading="lazy">`)
  })

  // 6. Links [label](url)
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, url, title) => {
    const safe = sanitizeUrl(url)
    const renderedLabel = renderInlineSimple(label, placeholders)
    if (!safe) return hold(renderedLabel)
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
    return hold(
      `<a class="cn-link" href="${escapeHtml(safe)}" data-external-url="${escapeHtml(safe)}"${titleAttr}>${renderedLabel}</a>`
    )
  })

  // 7. Escape remaining HTML
  text = escapeHtml(text)

  // 8. Autolinks (bare https://...)
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (m, pre, url) => {
    return `${pre}${hold(`<a class="cn-link" href="${url}" data-external-url="${url}">${url}</a>`)}`
  })

  // 9. Emphasis: bold+italic, bold, italic, strikethrough
  text = text.replace(/\*\*\*([^*]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
  text = text.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/__([^_]+?)__/g, '<strong>$1</strong>')
  text = text.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '<em>$1</em>')
  text = text.replace(/~~([^~]+?)~~/g, '<del>$1</del>')

  // 10. Restore placeholders (nested placeholders possible from links containing inline code)
  let guard = 0
  while (text.includes('\u0000P') && guard < 8) {
    text = text.replace(/\u0000P(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] ?? '')
    guard++
  }

  return text
}

function renderInlineSimple(label, placeholders) {
  let s = escapeHtml(label)
  s = s.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '<em>$1</em>')
  s = s.replace(/~~([^~]+?)~~/g, '<del>$1</del>')
  let guard = 0
  while (s.includes('\u0000P') && guard < 6) {
    s = s.replace(/\u0000P(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] ?? '')
    guard++
  }
  return s
}

const CALLOUT_LABELS = {
  NOTE: { cls: 'note', icon: 'ℹ', label: 'Note' },
  TIP: { cls: 'tip', icon: '✦', label: 'Tip' },
  IMPORTANT: { cls: 'important', icon: '★', label: 'Important' },
  WARNING: { cls: 'warning', icon: '⚠', label: 'Warning' },
  CAUTION: { cls: 'caution', icon: '⛔', label: 'Caution' }
}

/**
 * Render full GFM Markdown document to HTML plus extracted interactive payload maps
 * (tables Markdown/CSV, code blocks, headings) so event handlers can copy cleanly without storing huge attributes in DOM.
 */
export function renderMarkdown(markdown, strings = {}) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n')
  const html = []
  const tables = []
  const codeBlocks = []
  let i = 0

  const copyMdLabel = escapeHtml(strings.copyMd || 'Copy MD')
  const copyCsvLabel = escapeHtml(strings.copyCsv || 'Copy CSV')
  const copySectionLabel = escapeHtml(strings.copySection || 'Copy Section')
  const copyCodeLabel = escapeHtml(strings.copyCode || 'Copy')

  function isBlockBoundary(lineIdx) {
    if (lineIdx >= lines.length) return true
    const l = lines[lineIdx]
    if (!l.trim()) return true
    if (/^\s*(`{3,}|~{3,})/.test(l)) return true
    if (/^#{1,6}\s+/.test(l)) return true
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(l)) return true
    if (/^\s*>/.test(l)) return true
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(l)) return true
    if (/^\s*\$\$\s*$/.test(l)) return true
    if (/^\s*<details\b[^>]*>\s*$/i.test(l)) return true
    if (lineIdx + 1 < lines.length && l.includes('|') && isTableSeparatorLine(lines[lineIdx + 1])) return true
    return false
  }

  while (i < lines.length) {
    const line = lines[i]

    // Blank line
    if (!line.trim()) {
      i++
      continue
    }

    // Fenced code block
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const fenceChar = marker[0]
      const fenceLen = marker.length
      const lang = fenceMatch[2].trim().split(/\s+/)[0] || ''
      const body = []
      i++
      while (i < lines.length) {
        const endMatch = lines[i].match(/^\s*(`{3,}|~{3,})\s*$/)
        if (endMatch && endMatch[1][0] === fenceChar && endMatch[1].length >= fenceLen) {
          i++
          break
        }
        body.push(lines[i])
        i++
      }
      const codeIdx = codeBlocks.length
      const codeText = body.join('\n')
      codeBlocks.push({ lang, code: codeText })
      html.push(
        `<div class="cn-code-block" data-code-idx="${codeIdx}">` +
          `<div class="cn-code-header">` +
            `<span class="cn-code-lang">${escapeHtml(lang || 'text')}</span>` +
            `<button type="button" class="cn-chip-btn" data-action="copy-code" data-code-idx="${codeIdx}">${copyCodeLabel}</button>` +
          `</div>` +
          `<pre><code>${escapeHtml(codeText)}</code></pre>` +
        `</div>`
      )
      continue
    }

    // Block math $$...$$
    if (/^\s*\$\$\s*$/.test(line)) {
      const body = []
      i++
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) {
        body.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      html.push(`<pre class="cn-math-block"><code>${escapeHtml(body.join('\n'))}</code></pre>`)
      continue
    }

    // Collapsible <details>...</details> block (produced by HTML->MD converter or authored in GFM)
    if (/^\s*<details\b[^>]*>\s*$/i.test(line)) {
      const isOpen = /\bopen\b/i.test(line)
      const innerLines = []
      let depth = 1
      let j = i + 1
      let foundClose = false
      while (j < lines.length) {
        if (/^\s*<details\b[^>]*>\s*$/i.test(lines[j])) {
          depth++
          innerLines.push(lines[j])
        } else if (/^\s*<\/details>\s*$/i.test(lines[j])) {
          depth--
          if (depth === 0) {
            foundClose = true
            j++
            break
          }
          innerLines.push(lines[j])
        } else {
          innerLines.push(lines[j])
        }
        j++
      }
      if (foundClose) {
        let summaryText = 'Details'
        const bodyLines = []
        let summaryCaptured = false
        for (const il of innerLines) {
          if (!summaryCaptured) {
            const sm = il.match(/^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>\s*$/i)
            if (sm) {
              summaryText = sm[1].trim() || 'Details'
              summaryCaptured = true
              continue
            }
          }
          bodyLines.push(il)
        }
        const innerRendered = renderMarkdown(bodyLines.join('\n'), strings)
        // Re-index nested tables/codeBlocks into parent arrays
        const baseTableIdx = tables.length
        const baseCodeIdx = codeBlocks.length
        tables.push(...innerRendered.tables)
        codeBlocks.push(...innerRendered.codeBlocks)
        const adjustedHtml = innerRendered.html
          .replace(/data-table-idx="(\d+)"/g, (_, idx) => `data-table-idx="${baseTableIdx + Number(idx)}"`)
          .replace(/data-code-idx="(\d+)"/g, (_, idx) => `data-code-idx="${baseCodeIdx + Number(idx)}"`)
        html.push(
          `<details class="cn-details"${isOpen ? ' open' : ''}>` +
            `<summary class="cn-summary">${renderInline(summaryText)}</summary>` +
            `<div class="cn-details-body">${adjustedHtml}</div>` +
          `</details>`
        )
        i = j
        continue
      }
    }

    // Horizontal rule
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      html.push('<hr class="cn-hr">')
      i++
      continue
    }

    // Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const content = headingMatch[2]
      const headingLine = i
      html.push(
        `<div class="cn-heading-wrap" data-heading-line="${headingLine}" data-heading-level="${level}">` +
          `<h${level} class="cn-h cn-h${level}" id="cn-h-${headingLine}">${renderInline(content)}</h${level}>` +
          `<button type="button" class="cn-hover-btn" data-action="copy-section" data-heading-line="${headingLine}" data-heading-level="${level}" title="${copySectionLabel}">${copySectionLabel}</button>` +
        `</div>`
      )
      i++
      continue
    }

    // GFM Table
    if (i + 1 < lines.length && line.includes('|') && isTableSeparatorLine(lines[i + 1])) {
      const startLine = i
      const header = splitTableRow(line)
      const aligns = parseAlignments(lines[i + 1])
      const bodyRows = []
      i += 2
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        bodyRows.push(splitTableRow(lines[i]))
        i++
      }
      const rawTableMd = lines.slice(startLine, i).join('\n')
      const colCount = Math.max(header.length, aligns.length, ...bodyRows.map((r) => r.length), 1)
      const normHeader = Array.from({ length: colCount }, (_, c) => header[c] ?? '')
      const normBody = bodyRows.map((r) => Array.from({ length: colCount }, (_, c) => r[c] ?? ''))

      const tableIdx = tables.length
      tables.push({
        markdown: rawTableMd,
        csv: tableToCsv(normHeader, normBody)
      })

      const alignAttr = (c) => (aligns[c] ? ` style="text-align:${aligns[c]}"` : '')
      const theadHtml =
        '<thead><tr>' +
        normHeader.map((cell, c) => `<th${alignAttr(c)}>${renderInline(cell, { allowBr: true })}</th>`).join('') +
        '</tr></thead>'
      const tbodyHtml =
        '<tbody>' +
        normBody
          .map(
            (row) =>
              '<tr>' +
              row.map((cell, c) => `<td${alignAttr(c)}>${renderInline(cell, { allowBr: true })}</td>`).join('') +
              '</tr>'
          )
          .join('') +
        '</tbody>'

      html.push(
        `<div class="cn-table-card" data-table-idx="${tableIdx}">` +
          `<div class="cn-table-actions">` +
            `<button type="button" class="cn-chip-btn" data-action="copy-table-md" data-table-idx="${tableIdx}">${copyMdLabel}</button>` +
            `<button type="button" class="cn-chip-btn" data-action="copy-table-csv" data-table-idx="${tableIdx}">${copyCsvLabel}</button>` +
          `</div>` +
          `<div class="cn-table-scroll"><table class="cn-table">${theadHtml}${tbodyHtml}</table></div>` +
        `</div>`
      )
      continue
    }

    // Blockquote / Callout
    if (/^\s*>/.test(line)) {
      const qLines = []
      while (i < lines.length && (/^\s*>/.test(lines[i]) || (lines[i].trim() !== '' && !isBlockBoundary(i)))) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''))
        i++
      }
      const calloutMatch = qLines[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i)
      if (calloutMatch) {
        const key = calloutMatch[1].toUpperCase()
        const meta = CALLOUT_LABELS[key] || CALLOUT_LABELS.NOTE
        const titleTail = calloutMatch[2]?.trim()
        const innerMd = qLines.slice(1).join('\n')
        const innerRendered = innerMd.trim() ? renderMarkdown(innerMd, strings).html : ''
        html.push(
          `<div class="cn-callout cn-callout-${meta.cls}">` +
            `<div class="cn-callout-title"><span>${meta.icon}</span><span>${escapeHtml(titleTail || meta.label)}</span></div>` +
            `<div class="cn-callout-body">${innerRendered}</div>` +
          `</div>`
        )
      } else {
        const innerRendered = renderMarkdown(qLines.join('\n'), strings).html
        html.push(`<blockquote class="cn-blockquote">${innerRendered}</blockquote>`)
      }
      continue
    }

    // Lists (unordered / ordered / task list, with nesting)
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const { rendered, nextIdx } = renderListBlock(lines, i)
      html.push(rendered)
      i = nextIdx
      continue
    }

    // Paragraph
    const pLines = []
    while (i < lines.length && !isBlockBoundary(i)) {
      pLines.push(lines[i])
      i++
    }
    if (pLines.length > 0) {
      const joined = pLines
        .map((l, idx) => (idx < pLines.length - 1 && l.endsWith('  ') ? l.trimEnd() + '<br>' : l))
        .join('\n')
        .replace(/\n/g, ' ')
      html.push(`<p class="cn-p">${renderInline(joined, { allowBr: true })}</p>`)
    } else {
      i++
    }
  }

  return {
    html: html.join('\n'),
    tables,
    codeBlocks
  }
}

function renderListBlock(lines, startIdx) {
  const items = []
  let i = startIdx
  const baseIndent = (lines[i].match(/^(\s*)/)?.[1] || '').length
  const ordered = /^\s*\d+\.\s+/.test(lines[i])
  const tag = ordered ? 'ol' : 'ul'
  const startNumMatch = ordered ? lines[i].match(/^\s*(\d+)\.\s+/) : null
  const startAttr = startNumMatch && startNumMatch[1] !== '1' ? ` start="${startNumMatch[1]}"` : ''

  while (i < lines.length) {
    const l = lines[i]
    if (!l.trim()) {
      // Check if next non-empty line continues this list
      if (i + 1 < lines.length && /^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i + 1])) {
        const nextIndent = (lines[i + 1].match(/^(\s*)/)?.[1] || '').length
        if (nextIndent >= baseIndent) {
          i++
          continue
        }
      }
      break
    }

    const itemMatch = l.match(/^(\s*)(?:([-*+])|(\d+)\.)\s+(.*)$/)
    if (!itemMatch) break
    const indent = itemMatch[1].length
    if (indent < baseIndent) break

    if (indent > baseIndent) {
      // Nested list belongs to previous item
      const nested = renderListBlock(lines, i)
      if (items.length > 0) {
        items[items.length - 1].nested.push(nested.rendered)
      }
      i = nested.nextIdx
      continue
    }

    // Same level item, check if list type switched
    const itemOrdered = Boolean(itemMatch[3])
    if (itemOrdered !== ordered) break

    const lineNum = i
    let text = itemMatch[4]
    let task = null
    const taskMatch = text.match(/^\[([ xX])\]\s*(.*)$/)
    if (taskMatch) {
      task = taskMatch[1].toLowerCase() === 'x'
      text = taskMatch[2]
    }
    i++

    // Continuation lines indented under this item (not a new list marker)
    while (i < lines.length && lines[i].trim() !== '' && !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])) {
      const contIndent = (lines[i].match(/^(\s*)/)?.[1] || '').length
      if (contIndent > baseIndent) {
        text += ' ' + lines[i].trim()
        i++
      } else {
        break
      }
    }

    items.push({ lineNum, text, task, nested: [] })
  }

  const listClass = items.some((it) => it.task !== null) ? 'cn-list cn-task-list' : 'cn-list'
  const itemsHtml = items
    .map((it) => {
      const nestedHtml = it.nested.join('')
      if (it.task !== null) {
        return (
          `<li class="cn-task-item">` +
            `<label class="cn-task-label">` +
              `<input type="checkbox" class="cn-task-box" data-task-line="${it.lineNum}"${it.task ? ' checked' : ''}>` +
              `<span class="${it.task ? 'cn-task-done' : ''}">${renderInline(it.text)}</span>` +
            `</label>` +
            nestedHtml +
          `</li>`
        )
      }
      return `<li>${renderInline(it.text)}${nestedHtml}</li>`
    })
    .join('')

  return {
    rendered: `<${tag} class="${listClass}"${startAttr}>${itemsHtml}</${tag}>`,
    nextIdx: i
  }
}
