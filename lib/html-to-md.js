// High-fidelity HTML & TSV -> GFM Markdown converter tuned for Orca Chat UI and general web clips.
// Zero external dependencies. Uses native DOMParser in browser/Orca and a lightweight HTML parser fallback in Node tests.

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
])

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link', 'svg'])

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul'
])

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  ndash: '–',
  mdash: '—',
  rarr: '→',
  larr: '←',
  middot: '·',
  bull: '•',
  hellip: '…',
  copy: '©'
}

function decodeHtmlEntities(str) {
  return str.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
      if (!Number.isNaN(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return full
        }
      }
      return full
    }
    return HTML_ENTITIES[ent] ?? full
  })
}

/**
 * Minimal DOM-compatible HTML parser used ONLY when global DOMParser is absent (e.g., Node unit tests).
 * In Orca / Chromium, native DOMParser is always used.
 */
function parseHtmlFallback(html) {
  const root = createNode('body', {})
  const stack = [root]
  const raw = String(html || '')
  let pos = 0

  function createNode(tagName, attrs) {
    return {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      attrs,
      childNodes: [],
      getAttribute(name) {
        const k = name.toLowerCase()
        return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null
      },
      hasAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name.toLowerCase())
      },
      get textContent() {
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('')
      },
      querySelector(selector) {
        return queryFirst(this, selector)
      },
      querySelectorAll(selector) {
        const res = []
        collectMatches(this, selector, res)
        return res
      }
    }
  }

  function matchesSimple(el, sel) {
    if (el.nodeType !== 1) return false
    const s = sel.trim()
    if (s.startsWith('.')) {
      const cls = (el.getAttribute('class') || '').split(/\s+/)
      return cls.includes(s.slice(1))
    }
    const attrMatch = s.match(/^([a-z0-9-]+)?\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i)
    if (attrMatch) {
      if (attrMatch[1] && el.tagName.toLowerCase() !== attrMatch[1].toLowerCase()) return false
      if (!el.hasAttribute(attrMatch[2])) return false
      if (attrMatch[3] !== undefined && el.getAttribute(attrMatch[2]) !== attrMatch[3]) return false
      return true
    }
    return el.tagName.toLowerCase() === s.toLowerCase()
  }

  function queryFirst(node, sel) {
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        if (matchesSimple(child, sel)) return child
        const found = queryFirst(child, sel)
        if (found) return found
      }
    }
    return null
  }

  function collectMatches(node, sel, out) {
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        if (matchesSimple(child, sel)) out.push(child)
        collectMatches(child, sel, out)
      }
    }
  }

  while (pos < raw.length) {
    const lt = raw.indexOf('<', pos)
    if (lt === -1) {
      const txt = decodeHtmlEntities(raw.slice(pos))
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, nodeValue: txt })
      break
    }
    if (lt > pos) {
      const txt = decodeHtmlEntities(raw.slice(pos, lt))
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, nodeValue: txt })
    }
    if (raw.startsWith('<!--', lt)) {
      const end = raw.indexOf('-->', lt + 4)
      pos = end === -1 ? raw.length : end + 3
      continue
    }
    if (raw.startsWith('<!', lt) || raw.startsWith('<?', lt)) {
      const end = raw.indexOf('>', lt + 2)
      pos = end === -1 ? raw.length : end + 1
      continue
    }
    if (raw[lt + 1] === '/') {
      const end = raw.indexOf('>', lt + 2)
      const closeTag = raw.slice(lt + 2, end === -1 ? raw.length : end).trim().toUpperCase()
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === closeTag) {
          stack.length = i
          break
        }
      }
      pos = end === -1 ? raw.length : end + 1
      continue
    }

    // Open tag
    let i = lt + 1
    let tagEnd = -1
    let quote = null
    while (i < raw.length) {
      const ch = raw[i]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        tagEnd = i
        break
      }
      i++
    }
    if (tagEnd === -1) {
      pos = raw.length
      break
    }

    const inside = raw.slice(lt + 1, tagEnd)
    const selfClosing = inside.trimEnd().endsWith('/')
    const cleanInside = selfClosing ? inside.trimEnd().slice(0, -1) : inside
    const nameMatch = cleanInside.match(/^([a-zA-Z0-9:-]+)/)
    if (!nameMatch) {
      pos = tagEnd + 1
      continue
    }
    const tag = nameMatch[1].toLowerCase()
    const attrStr = cleanInside.slice(nameMatch[0].length)
    const attrs = {}
    const attrRe = /([a-zA-Z0-9_:@-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g
    let m
    while ((m = attrRe.exec(attrStr)) !== null) {
      attrs[m[1].toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? m[4] ?? '')
    }

    // Unwrap html/body wrappers directly into root
    if (tag === 'html' || tag === 'body') {
      pos = tagEnd + 1
      continue
    }

    const el = createNode(tag, attrs)
    stack[stack.length - 1].childNodes.push(el)
    if (!selfClosing && !VOID_TAGS.has(tag)) {
      if (tag === 'style' || tag === 'script') {
        const closeRe = new RegExp(`</${tag}\\s*>`, 'i')
        const rest = raw.slice(tagEnd + 1)
        const cm = closeRe.exec(rest)
        pos = cm ? tagEnd + 1 + cm.index + cm[0].length : raw.length
        continue
      }
      stack.push(el)
    }
    pos = tagEnd + 1
  }

  return root
}

function parseHtmlToBody(html) {
  // Strip Chromium StartFragment/EndFragment comments and strip huge inline style/script blocks early
  const cleaned = String(html || '')
    .replace(/<!--StartFragment-->|<!--EndFragment-->/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')

  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser()
    const doc = parser.parseFromString(cleaned, 'text/html')
    return doc.body
  }
  return parseHtmlFallback(cleaned)
}

function getAttr(el, name) {
  return el && typeof el.getAttribute === 'function' ? el.getAttribute(name) : null
}

function hasAttr(el, name) {
  return el && typeof el.hasAttribute === 'function' ? el.hasAttribute(name) : false
}

function getClasses(el) {
  const cls = getAttr(el, 'class') || ''
  return cls ? cls.trim().split(/\s+/) : []
}

function wrapInlineCode(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/\n+/g, ' ')
  if (!text) return ''
  let maxRun = 0
  const matches = text.match(/`+/g)
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length
    }
  }
  const fence = '`'.repeat(maxRun + 1)
  const needsPad = text.startsWith('`') || text.endsWith('`') || (text.startsWith(' ') && text.endsWith(' ') && text.trim() !== '')
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

function wrapCodeBlock(raw, lang = '') {
  const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/\n$/, '')
  let maxRun = 2
  const matches = text.match(/`{3,}/g)
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length
    }
  }
  const fence = '`'.repeat(maxRun + 1)
  const cleanLang = String(lang || '')
    .trim()
    .replace(/[^a-zA-Z0-9_+#.-]/g, '')
  return `\n\n${fence}${cleanLang}\n${text}\n${fence}\n\n`
}

function detectCodeLanguage(preEl, codeEl) {
  const sources = [codeEl, preEl].filter(Boolean)
  for (const el of sources) {
    const dataLang = getAttr(el, 'data-language') || getAttr(el, 'data-lang')
    if (dataLang) return dataLang.trim()
    for (const cls of getClasses(el)) {
      const m = cls.match(/^(?:language|lang)-([a-zA-Z0-9_+#.-]+)$/)
      if (m) return m[1]
    }
  }
  return ''
}

function escapePipesOutsideCode(str) {
  let out = ''
  let inCode = false
  let fenceLen = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === '`') {
      let run = 1
      while (i + run < str.length && str[i + run] === '`') run++
      if (!inCode) {
        inCode = true
        fenceLen = run
      } else if (run === fenceLen) {
        inCode = false
        fenceLen = 0
      }
      out += '`'.repeat(run)
      i += run - 1
      continue
    }
    if (ch === '|' && !inCode) {
      out += '\\|'
      continue
    }
    out += ch
  }
  return out
}

function isSkippableElement(el, options) {
  const tag = el.tagName.toLowerCase()
  if (SKIP_TAGS.has(tag)) return true
  if (getAttr(el, 'aria-hidden') === 'true' && !getClasses(el).includes('katex')) {
    return true
  }
  if (options.stripChatChrome) {
    if (
      hasAttr(el, 'data-native-chat-find-skip') ||
      hasAttr(el, 'data-native-chat-reply-actions') ||
      hasAttr(el, 'data-native-chat-copy-button')
    ) {
      return true
    }
    if (tag === 'button') {
      const text = (el.textContent || '').trim().toLowerCase()
      const label = (getAttr(el, 'aria-label') || '').toLowerCase()
      if (
        !text ||
        text === 'copy' ||
        text === 'copied' ||
        text === '복사' ||
        text === '복사됨' ||
        text === 'copy code' ||
        label.includes('copy') ||
        label.includes('복사') ||
        label.includes('scroll')
      ) {
        return true
      }
    }
  }
  return false
}

function isCodeBlockWrapper(el) {
  // Orca & GitHub code blocks often wrap a header bar (lang label + copy button) + <pre><code>
  if (!el || el.nodeType !== 1) return null
  const tag = el.tagName.toLowerCase()
  if (tag !== 'div' && tag !== 'figure') return null
  const directChildren = Array.from(el.childNodes || []).filter(
    (c) => c.nodeType === 1 || (c.nodeType === 3 && c.nodeValue.trim() !== '')
  )
  if (directChildren.length !== 2) return null
  const first = directChildren[0]
  const second = directChildren[1]
  if (first.nodeType !== 1 || second.nodeType !== 1) return null
  if (second.tagName.toLowerCase() !== 'pre') return null
  // First element looks like a small code-block header bar (contains language name and/or Copy button)
  const headerText = (first.textContent || '').trim()
  const hasCopyBtn =
    (typeof first.querySelector === 'function' && first.querySelector('button') !== null) ||
    /\b(copy|copied|복사)\b/i.test(headerText)
  if (hasCopyBtn && headerText.length <= 48) {
    const langCandidate = headerText
      .replace(/\b(copy code|copy|copied|복사됨|복사)\b/gi, '')
      .trim()
      .split(/\s+/)[0] || ''
    return { pre: second, headerLang: langCandidate }
  }
  return null
}

function extractKatexTex(el) {
  if (!el || typeof el.querySelector !== 'function') return null
  const ann = el.querySelector('annotation[encoding="application/x-tex"]') || el.querySelector('annotation')
  if (ann && ann.textContent && ann.textContent.trim()) {
    return ann.textContent.trim()
  }
  return null
}

/**
 * Convert an HTML string into clean GFM Markdown.
 * Returns { markdown, stats: { tables, headings, codeBlocks, inlineCode, lists } }.
 */
export function htmlToMarkdown(html, userOptions = {}) {
  const options = {
    recoverHeaderlessTables: true,
    stripChatChrome: true,
    ...userOptions
  }

  const stats = {
    tables: 0,
    headings: 0,
    codeBlocks: 0,
    inlineCode: 0,
    lists: 0
  }

  const body = parseHtmlToBody(html)

  function renderChildren(node, ctx) {
    let out = ''
    for (const child of node.childNodes || []) {
      out += renderNode(child, ctx)
    }
    return out
  }

  function renderTableCell(cellEl, ctx) {
    const raw = renderChildren(cellEl, { ...ctx, inTableCell: true })
    // Normalize internal line breaks to <br> while trimming excess whitespace
    const normalized = raw
      .replace(/\r\n?/g, '\n')
      .replace(/\n{2,}/g, '<br>')
      .replace(/\n/g, '<br>')
      .replace(/(?:<br>)+$/g, '')
      .replace(/^(?:<br>)+/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *<br> */g, '<br>')
      .trim()
    return escapePipesOutsideCode(normalized)
  }

  function renderTable(tableEl, ctx) {
    const headerRows = []
    const bodyRows = []
    const colAligns = []

    function collectRows(container, section) {
      for (const child of container.childNodes || []) {
        if (child.nodeType !== 1) continue
        const t = child.tagName.toLowerCase()
        if (t === 'thead') {
          collectRows(child, 'head')
        } else if (t === 'tbody' || t === 'tfoot') {
          collectRows(child, 'body')
        } else if (t === 'tr') {
          const cells = []
          let allTh = true
          let idx = 0
          for (const cell of child.childNodes || []) {
            if (cell.nodeType !== 1) continue
            const ct = cell.tagName.toLowerCase()
            if (ct !== 'th' && ct !== 'td') continue
            if (ct !== 'th') allTh = false
            const align = (getAttr(cell, 'align') || '').toLowerCase()
            if (align && !colAligns[idx]) colAligns[idx] = align
            const style = getAttr(cell, 'style') || ''
            const ta = style.match(/text-align\s*:\s*(left|center|right)/i)
            if (ta && !colAligns[idx]) colAligns[idx] = ta[1].toLowerCase()

            const colspan = Math.max(1, Math.min(20, parseInt(getAttr(cell, 'colspan') || '1', 10) || 1))
            cells.push(renderTableCell(cell, ctx))
            for (let k = 1; k < colspan; k++) cells.push('')
            idx += colspan
          }
          if (cells.length === 0) continue
          if (section === 'head' || (section === 'auto' && headerRows.length === 0 && allTh)) {
            headerRows.push(cells)
          } else {
            bodyRows.push(cells)
          }
        }
      }
    }

    collectRows(tableEl, 'auto')

    let header = headerRows[0] || null
    const dataRows = [...headerRows.slice(1), ...bodyRows]

    if (!header) {
      if (dataRows.length === 0) return ''
      if (options.recoverHeaderlessTables) {
        header = dataRows.shift()
      } else {
        const colCount = Math.max(...dataRows.map((r) => r.length))
        header = Array.from({ length: colCount }, (_, i) => `Col ${i + 1}`)
      }
    }

    const colCount = Math.max(header.length, ...dataRows.map((r) => r.length), 1)
    const padRow = (row) => Array.from({ length: colCount }, (_, i) => row[i] ?? '')

    const sepCells = Array.from({ length: colCount }, (_, i) => {
      const al = colAligns[i]
      if (al === 'center') return ':---:'
      if (al === 'right') return '---:'
      if (al === 'left') return ':---'
      return '---'
    })

    const lines = [
      `| ${padRow(header).join(' | ')} |`,
      `| ${sepCells.join(' | ')} |`,
      ...dataRows.map((r) => `| ${padRow(r).join(' | ')} |`)
    ]

    stats.tables++
    return `\n\n${lines.join('\n')}\n\n`
  }

  function renderList(listEl, ctx, ordered) {
    const startAttr = ordered ? parseInt(getAttr(listEl, 'start') || '1', 10) : 1
    let num = Number.isNaN(startAttr) ? 1 : startAttr
    const indent = '  '.repeat(ctx.listDepth)
    const items = []

    for (const child of listEl.childNodes || []) {
      if (child.nodeType !== 1 || child.tagName.toLowerCase() !== 'li') continue
      stats.lists++

      // Check for task-list checkbox
      let taskPrefix = ''
      const liChildren = Array.from(child.childNodes || [])
      let checkboxNode = null
      for (const c of liChildren) {
        if (c.nodeType === 1 && c.tagName.toLowerCase() === 'input' && getAttr(c, 'type') === 'checkbox') {
          checkboxNode = c
          break
        }
        if (c.nodeType === 1 && c.tagName.toLowerCase() === 'p') {
          const firstInP = Array.from(c.childNodes || []).find((n) => n.nodeType === 1)
          if (firstInP && firstInP.tagName.toLowerCase() === 'input' && getAttr(firstInP, 'type') === 'checkbox') {
            checkboxNode = firstInP
            break
          }
        }
      }
      if (checkboxNode) {
        const checked = hasAttr(checkboxNode, 'checked') && getAttr(checkboxNode, 'checked') !== 'false'
        taskPrefix = checked ? '[x] ' : '[ ] '
      }

      const content = renderChildren(child, {
        ...ctx,
        listDepth: ctx.listDepth + 1,
        skipCheckbox: checkboxNode
      })
        .replace(/^\n+|\n+$/g, '')

      const bullet = ordered ? `${num++}. ` : '- '
      const lines = content.split('\n')
      const firstLine = `${indent}${bullet}${taskPrefix}${lines[0] || ''}`
      const rest = lines
        .slice(1)
        .map((line) => {
          if (!line.trim()) return ''
          // Already indented nested list keeps its indent
          if (/^\s*([-*+]|\d+\.)\s/.test(line)) return line
          return `${indent}  ${line}`
        })
        .join('\n')

      items.push(rest ? `${firstLine}\n${rest}` : firstLine)
    }

    const joined = items.join('\n')
    if (ctx.listDepth > 0) {
      return `\n${joined}`
    }
    return `\n\n${joined}\n\n`
  }

  function renderNode(node, ctx) {
    if (!node) return ''

    // Text node
    if (node.nodeType === 3) {
      let txt = node.nodeValue || ''
      if (ctx.inPre) return txt
      // Collapse ASCII whitespace sequences (preserve non-breaking spaces as normal space)
      txt = txt.replace(/\u00a0/g, ' ').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ')
      return txt
    }

    if (node.nodeType !== 1) return ''
    if (ctx.skipCheckbox && node === ctx.skipCheckbox) return ''
    if (isSkippableElement(node, options)) return ''

    const tag = node.tagName.toLowerCase()
    const classes = getClasses(node)

    // KaTeX math blocks / inline math
    if (classes.includes('katex-display')) {
      const tex = extractKatexTex(node)
      if (tex) return `\n\n$$\n${tex}\n$$\n\n`
    }
    if (classes.includes('katex')) {
      const tex = extractKatexTex(node)
      if (tex) return `$${tex}$`
    }

    // Code block wrapper (Orca / GitHub header + <pre>)
    const wrappedCode = isCodeBlockWrapper(node)
    if (wrappedCode) {
      const { pre, headerLang } = wrappedCode
      const codeEl = typeof pre.querySelector === 'function' ? pre.querySelector('code') : null
      const lang = detectCodeLanguage(pre, codeEl) || headerLang
      const codeText = (codeEl ? codeEl.textContent : pre.textContent) || ''
      stats.codeBlocks++
      return wrapCodeBlock(codeText, lang)
    }

    // Compact chat heading (<span role="heading" aria-level="2">)
    if (getAttr(node, 'role') === 'heading') {
      const lvl = Math.max(1, Math.min(6, parseInt(getAttr(node, 'aria-level') || '2', 10) || 2))
      const text = renderChildren(node, ctx).trim()
      if (!text) return ''
      stats.headings++
      return `\n\n${'#'.repeat(lvl)} ${text}\n\n`
    }

    switch (tag) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const lvl = parseInt(tag[1], 10)
        const text = renderChildren(node, ctx).replace(/\n+/g, ' ').trim()
        if (!text) return ''
        stats.headings++
        if (ctx.inTableCell) return `**${text}**`
        return `\n\n${'#'.repeat(lvl)} ${text}\n\n`
      }

      case 'p': {
        const inner = renderChildren(node, ctx).trim()
        if (!inner) return ''
        if (ctx.inTableCell) return `${inner}<br>`
        return `\n\n${inner}\n\n`
      }

      case 'br':
        return ctx.inTableCell ? '<br>' : '  \n'

      case 'hr':
        return ctx.inTableCell ? ' ' : '\n\n---\n\n'

      case 'pre': {
        const codeEl = typeof node.querySelector === 'function' ? node.querySelector('code') : null
        const lang = detectCodeLanguage(node, codeEl)
        const codeText = (codeEl ? codeEl.textContent : node.textContent) || ''
        stats.codeBlocks++
        if (ctx.inTableCell) return wrapInlineCode(codeText.trim())
        return wrapCodeBlock(codeText, lang)
      }

      case 'code': {
        if (ctx.inPre) return node.textContent || ''
        const text = (node.textContent || '').trim()
        if (!text) return ''
        stats.inlineCode++
        return wrapInlineCode(text)
      }

      case 'strong':
      case 'b': {
        const inner = renderChildren(node, ctx)
        if (!inner.trim()) return ''
        const lead = inner.match(/^\s*/)[0]
        const trail = inner.match(/\s*$/)[0]
        return `${lead}**${inner.trim()}**${trail}`
      }

      case 'em':
      case 'i': {
        const inner = renderChildren(node, ctx)
        if (!inner.trim()) return ''
        const lead = inner.match(/^\s*/)[0]
        const trail = inner.match(/\s*$/)[0]
        return `${lead}*${inner.trim()}*${trail}`
      }

      case 'del':
      case 's':
      case 'strike': {
        const inner = renderChildren(node, ctx)
        if (!inner.trim()) return ''
        const lead = inner.match(/^\s*/)[0]
        const trail = inner.match(/\s*$/)[0]
        return `${lead}~~${inner.trim()}~~${trail}`
      }

      case 'a': {
        const href = (getAttr(node, 'href') || '').trim()
        const inner = renderChildren(node, ctx).trim()
        if (!inner && !href) return ''
        if (!href || href.startsWith('javascript:')) return inner
        // Avoid redundant [https://a.com](https://a.com) when identical unless inside markdown
        if (inner === href) return `[${inner}](${href})`
        return `[${inner || href}](${href})`
      }

      case 'img': {
        const src = (getAttr(node, 'src') || '').trim()
        const alt = (getAttr(node, 'alt') || '').trim().replace(/\]/g, '\\]')
        if (!src) return alt
        return `![${alt}](${src})`
      }

      case 'blockquote': {
        const inner = renderChildren(node, ctx).trim()
        if (!inner) return ''
        const quoted = inner
          .split('\n')
          .map((line) => (line.trim() ? `> ${line}` : '>'))
          .join('\n')
        return `\n\n${quoted}\n\n`
      }

      case 'ul':
        return renderList(node, ctx, false)

      case 'ol':
        return renderList(node, ctx, true)

      case 'table':
        return renderTable(node, ctx)

      case 'tr': {
        // Standalone copied <tr> fragment without <table> wrapper
        const fakeTable = { childNodes: [node] }
        return renderTable(fakeTable, ctx)
      }

      case 'details': {
        const summaryEl = typeof node.querySelector === 'function' ? node.querySelector('summary') : null
        const summaryText = summaryEl ? renderChildren(summaryEl, ctx).trim() : 'Details'
        const rest = Array.from(node.childNodes || [])
          .filter((c) => c !== summaryEl)
          .map((c) => renderNode(c, ctx))
          .join('')
          .trim()
        return `\n\n<details>\n<summary>${summaryText}</summary>\n\n${rest}\n\n</details>\n\n`
      }

      case 'input':
        return ''

      default: {
        // GitHub / Orca callouts rendered as divs
        const calloutKind = getAttr(node, 'data-callout') || getAttr(node, 'data-alert')
        if (calloutKind) {
          const inner = renderChildren(node, ctx).trim()
          const lines = inner.split('\n').map((l) => (l.trim() ? `> ${l}` : '>'))
          return `\n\n> [!${calloutKind.toUpperCase()}]\n${lines.join('\n')}\n\n`
        }

        const inner = renderChildren(node, ctx)
        if (!inner) return ''
        if (BLOCK_TAGS.has(tag)) {
          if (ctx.inTableCell) return inner
          const trimmed = inner.trim()
          if (!trimmed) return ''
          return `\n\n${trimmed}\n\n`
        }
        return inner
      }
    }
  }

  let md = renderChildren(body, { inPre: false, inTableCell: false, listDepth: 0 })

  // Clean up excessive spacing and leading/trailing blank lines
  md = md
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (options.stripChatChrome) {
    // Strip Orca visual directive lines if present
    md = md.replace(/^:::orca-visual[^\n]*\n[\s\S]*?^:::\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
  }

  return { markdown: md, stats }
}

/**
 * Convert multi-row TSV (tab-separated text) into a GFM Markdown table if it looks tabular.
 * Returns { markdown, stats } or null if not tabular.
 */
export function tsvToMarkdownTable(plain) {
  const lines = String(plain || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '')

  if (lines.length < 2) return null

  // Group contiguous tab-separated blocks while keeping non-tab lines (e.g., headings above table)
  const out = []
  let tableCount = 0
  let i = 0

  while (i < lines.length) {
    if (lines[i].includes('\t')) {
      const start = i
      while (i < lines.length && lines[i].includes('\t')) i++
      const block = lines.slice(start, i)
      const parsed = block.map((row) => row.split('\t').map((c) => escapePipesOutsideCode(c.trim())))
      const colCount = Math.max(...parsed.map((r) => r.length))
      if (block.length >= 2 && colCount >= 2) {
        const pad = (r) => Array.from({ length: colCount }, (_, idx) => r[idx] ?? '')
        out.push(`| ${pad(parsed[0]).join(' | ')} |`)
        out.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`)
        for (let r = 1; r < parsed.length; r++) {
          out.push(`| ${pad(parsed[r]).join(' | ')} |`)
        }
        out.push('')
        tableCount++
        continue
      }
      for (const l of block) out.push(l)
    } else {
      out.push(lines[i])
      i++
    }
  }

  if (tableCount === 0) return null
  return {
    markdown: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    stats: { tables: tableCount, headings: 0, codeBlocks: 0, inlineCode: 0, lists: 0 }
  }
}

/**
 * Detect if plain text already contains Markdown formatting (e.g. from Copy message button).
 */
export function looksLikeMarkdown(text) {
  const s = String(text || '')
  return (
    /^#{1,6}\s+\S/m.test(s) ||
    /^\s*\|.+\|\s*\n\s*\|[\s:-]+\|/m.test(s) ||
    /^\s*```/m.test(s) ||
    /^\s*[-*+]\s+\[[ xX]\]\s+/m.test(s)
  )
}

/**
 * High-level smart paste entry point.
 * Accepts { html, plain, options } from a ClipboardEvent or clipboard read.
 */
export function convertClipboardToMarkdown({ html = '', plain = '', options = {} }) {
  const opts = {
    recoverHeaderlessTables: true,
    convertTsvToTable: true,
    stripChatChrome: true,
    ...options
  }

  const trimmedHtml = String(html || '').trim()
  const rawPlain = String(plain || '').replace(/\r\n?/g, '\n')

  // If plain text already looks like raw Markdown (e.g. copied from Copy message button or a code editor)
  // AND HTML has no real semantic structure (just <pre>/<span>/<div> from a code editor), prefer raw Markdown!
  const htmlHasRichStructure =
    trimmedHtml &&
    /<(h[1-6]|table|tr|th|td|ul|ol|li|blockquote|code|pre|strong|b|em|i|a\s+href|del|s|img|hr)\b|role="heading"|katex/i.test(
      trimmedHtml
    )

  if (trimmedHtml && htmlHasRichStructure) {
    // Check if this is actually syntax-highlighted Markdown copied from VS Code / Monaco (<div style="font-family: ...">)
    const isCodeEditorHtml =
      /<meta[^>]*charset[^>]*>[\s\S]*?<div[^>]*font-family[^>]*monospace/i.test(trimmedHtml) &&
      !/<(table|h[1-6]|ul|ol|blockquote)\b/i.test(trimmedHtml)

    if (!isCodeEditorHtml) {
      const result = htmlToMarkdown(trimmedHtml, opts)
      if (result.markdown) {
        return {
          markdown: result.markdown,
          kind: 'html',
          stats: result.stats
        }
      }
    }
  }

  if (looksLikeMarkdown(rawPlain)) {
    return {
      markdown: rawPlain.trimEnd(),
      kind: 'markdown',
      stats: { tables: 0, headings: 0, codeBlocks: 0, inlineCode: 0, lists: 0 }
    }
  }

  if (opts.convertTsvToTable && rawPlain.includes('\t')) {
    const tsv = tsvToMarkdownTable(rawPlain)
    if (tsv) {
      return {
        markdown: tsv.markdown,
        kind: 'tsv',
        stats: tsv.stats
      }
    }
  }

  return {
    markdown: rawPlain,
    kind: 'plain',
    stats: { tables: 0, headings: 0, codeBlocks: 0, inlineCode: 0, lists: 0 }
  }
}
