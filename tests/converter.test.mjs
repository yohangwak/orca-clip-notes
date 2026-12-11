import test from 'node:test'
import assert from 'node:assert/strict'
import { htmlToMarkdown, tsvToMarkdownTable, convertClipboardToMarkdown } from '../lib/html-to-md.js'
import { renderMarkdown } from '../lib/md-render.js'
import {
  formatMarkdownTables,
  extractOutline,
  extractSectionMarkdown,
  tableToCsv,
  deriveTitleFromMarkdown
} from '../lib/md-utils.js'

test('converts Orca Chat UI heading + table + inline code badges cleanly (even >100KB bloated HTML)', () => {
  const hugeStyle =
    'color: rgb(231, 233, 238); --tw-border-spacing-x: 0; --tw-border-spacing-y: 0; font-family: -apple-system, sans-serif; ' +
    'box-sizing: border-box; '.repeat(35)

  const rows = Array.from({ length: 45 }, (_, i) => {
    return (
      `<tr style="${hugeStyle}">` +
      `<td style="${hugeStyle}">봇 행 메뉴 (<code style="${hugeStyle}">bots.row.markUnread_${i}</code>)</td>` +
      `<td style="${hugeStyle}"><code style="${hugeStyle}">Mark Unread</code></td>` +
      `<td style="${hugeStyle}"><code style="${hugeStyle}">읽지 않은 것으로 표시</code></td>` +
      `<td style="${hugeStyle}">#60281 누락분 → 읽지 않음으로 표시</td>` +
      `</tr>`
    )
  }).join('')

  const html =
    `<!--StartFragment-->` +
    `<h2 style="${hugeStyle}">2. 화면별 번역 오역·어색한 표현 점검 결과 (<code>.tsx</code> 문맥 검증 완료)</h2>` +
    `<h3 style="${hugeStyle}">① 사이드바 · 탭 바 · 활동 · 봇 메뉴 (<code>#60281</code> 바로 이웃)</h3>` +
    `<table style="${hugeStyle}"><thead><tr><th>화면/키</th><th>영어</th><th>현재 한국어</th><th>문제 및 권장 수정</th></tr></thead>` +
    `<tbody>${rows}</tbody></table><!--EndFragment-->`

  // Verify test fixture genuinely exceeds Orca's 64KB Rich Editor cutoff
  assert.ok(Buffer.byteLength(html, 'utf8') > 100 * 1024, 'fixture should exceed 100KB')

  const res = convertClipboardToMarkdown({ html, plain: 'flat fallback text' })
  assert.equal(res.kind, 'html')
  assert.equal(res.stats.tables, 1)
  assert.equal(res.stats.headings, 2)
  assert.ok(res.markdown.includes('## 2. 화면별 번역 오역·어색한 표현 점검 결과 (`.tsx` 문맥 검증 완료)'))
  assert.ok(res.markdown.includes('### ① 사이드바 · 탭 바 · 활동 · 봇 메뉴 (`#60281` 바로 이웃)'))
  assert.ok(res.markdown.includes('| 화면/키 | 영어 | 현재 한국어 | 문제 및 권장 수정 |'))
  assert.ok(res.markdown.includes('| --- | --- | --- | --- |'))
  assert.ok(res.markdown.includes('| 봇 행 메뉴 (`bots.row.markUnread_0`) | `Mark Unread` | `읽지 않은 것으로 표시` | #60281 누락분 → 읽지 않음으로 표시 |'))
  assert.ok(res.markdown.includes('bots.row.markUnread_44'))
})

test('recovers headerless partial table drags (tbody only, no thead/th)', () => {
  const html =
    `<table><tbody>` +
    `<tr><td><code>SidebarHeader</code></td><td>New workspace</td><td>새 워크스페이스</td></tr>` +
    `<tr><td><code>TabBar</code></td><td>New Terminal</td><td>새 터미널</td></tr>` +
    `</tbody></table>`

  const res = htmlToMarkdown(html, { recoverHeaderlessTables: true })
  assert.equal(res.stats.tables, 1)
  assert.equal(
    res.markdown,
    `| \`SidebarHeader\` | New workspace | 새 워크스페이스 |\n| --- | --- | --- |\n| \`TabBar\` | New Terminal | 새 터미널 |`
  )
})

test('escapes literal pipes in table cells while preserving pipes inside inline code', () => {
  const html = `<table><thead><tr><th>Expr</th><th>Note</th></tr></thead><tbody><tr><td><code>a | b</code></td><td>left | right</td></tr></tbody></table>`
  const res = htmlToMarkdown(html)
  assert.ok(res.markdown.includes('| `a | b` | left \\| right |'))
})

test('strips Orca Chat code block Copy button chrome and keeps language fence', () => {
  const html =
    `<div class="code-wrap">` +
    `<div class="code-head"><span>typescript</span><button aria-label="Copy code">Copy</button></div>` +
    `<pre><code class="language-typescript">const x = 1\nconsole.log(x)</code></pre>` +
    `</div>`

  const res = htmlToMarkdown(html, { stripChatChrome: true })
  assert.equal(res.stats.codeBlocks, 1)
  assert.equal(res.markdown, '```typescript\nconst x = 1\nconsole.log(x)\n```')
})

test('extracts KaTeX TeX annotations without duplicating math text', () => {
  const html =
    `<p>Formula: <span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">E=mc2</span></span></p>`
  const res = htmlToMarkdown(html)
  assert.equal(res.markdown, 'Formula: $E = mc^2$')
})

test('converts nested lists and task lists accurately', () => {
  const html =
    `<ul>` +
    `<li><input type="checkbox" checked>Done item</li>` +
    `<li><input type="checkbox">Todo item<ul><li>Sub item</li></ul></li>` +
    `</ul>`
  const res = htmlToMarkdown(html)
  assert.equal(res.markdown, '- [x] Done item\n- [ ] Todo item\n  - Sub item')
})

test('converts tab-separated plain text (TSV) into GFM table when HTML is absent', () => {
  const plain = `화면/키\t영어\t한국어\n봇 메뉴\tMark Unread\t읽지 않음으로 표시\n활동\tMark all read\t모두 읽음으로 표시`
  const res = convertClipboardToMarkdown({ html: '', plain })
  assert.equal(res.kind, 'tsv')
  assert.equal(res.stats.tables, 1)
  assert.ok(res.markdown.includes('| 화면/키 | 영어 | 한국어 |'))
  assert.ok(res.markdown.includes('| --- | --- | --- |'))
})

test('preserves raw Markdown copied via Copy message button', () => {
  const rawMd = `## Title\n\n| A | B |\n| --- | --- |\n| 1 | 2 |`
  const res = convertClipboardToMarkdown({ html: '', plain: rawMd })
  assert.equal(res.kind, 'markdown')
  assert.equal(res.markdown, rawMd)
})

test('renders Markdown tables, code blocks, checklists, and escapes XSS cleanly', () => {
  const md = [
    '## Section 1',
    '',
    '| Key | Value |',
    '| --- | ---: |',
    '| `foo` | <script>alert(1)</script> |',
    '',
    '- [ ] Open task',
    '- [x] Done task',
    '',
    '```js',
    'const a = 1 < 2',
    '```'
  ].join('\n')

  const rendered = renderMarkdown(md)
  assert.equal(rendered.tables.length, 1)
  assert.equal(rendered.codeBlocks.length, 1)
  assert.ok(!rendered.html.includes('<script>alert(1)</script>'))
  assert.ok(rendered.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(rendered.html.includes('cn-inline-code'))
  assert.ok(rendered.html.includes('data-task-line="6"'))
  assert.ok(rendered.html.includes('data-task-line="7"'))
})

test('table formatter, outline, section extraction, and CSV export work cleanly', () => {
  const md = [
    '# Top',
    'Intro',
    '## First',
    '| 이름 | 값 |',
    '| --- | --- |',
    '| `a` | 100 |',
    '## Second',
    'End'
  ].join('\n')

  const outline = extractOutline(md)
  assert.equal(outline.length, 3)
  assert.equal(outline[1].text, 'First')

  const sec = extractSectionMarkdown(md, outline[1].line, outline[1].level)
  assert.ok(sec.startsWith('## First'))
  assert.ok(!sec.includes('## Second'))

  const formatted = formatMarkdownTables(md)
  assert.equal(formatted.tableCount, 1)
  assert.ok(formatted.text.includes('| 이름 | 값  |'))

  const csv = tableToCsv(['Key', 'Note'], [['`foo`', 'a, b']])
  assert.equal(csv, 'Key,Note\nfoo,"a, b"')

  assert.equal(deriveTitleFromMarkdown(md), 'Top')
})
