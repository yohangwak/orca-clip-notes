<p align="center">
  <img src="images/icon.png" alt="Clip Notes icon" width="84" height="84" />
</p>

<h1 align="center">Clip Notes for Orca</h1>

<p align="center">
  Chat clipper &amp; smart Markdown scrapbook for Orca — drag-copy tables, partial rows, code, checklists, and sections straight into clean GFM Markdown.
</p>

<p align="center">
  <a href="https://orca.dev/plugins/yohangwak.clip-notes?catalog=community"><strong>Open in Orca</strong></a>
  &nbsp;·&nbsp;
  <a href="#visual-tour">Visual Tour</a>
  &nbsp;·&nbsp;
  <a href="#shortcuts">Shortcuts</a>
  &nbsp;·&nbsp;
  <a href="#permissions--privacy">Privacy</a>
</p>

<p align="center">
  <img src="images/cover.png" alt="Clip Notes for Orca cover showing a selected chat table pasted into a clean GFM Markdown card" />
</p>

---

## Why Clip Notes?

AI replies in Orca Chat often contain huge comparison tables, migration checklists, SQL snippets, and multi-section reviews—and you usually only want to keep **one snippet or table** without copying the whole conversation.

When Chromium copies a selection from chat or the web, inline styles frequently bloat `text/html` past 64 KB, causing standard rich editors to drop formatting and paste flat plain text. **Clip Notes** strips the bloat, converts rich HTML or TSV straight into clean GFM Markdown, and gives you 1-click **Copy MD**, **Copy CSV**, and **Copy Section** buttons—all inside Orca's **`sandboxed-ui`** profile (zero network, zero filesystem access).

---

## Visual Tour

### 1. Sidebar Chat Clipper & Scrapbook

![Sidebar Chat Clipper converting a selected table into a GFM Markdown card](images/screenshot-1-sidebar-clipper.png)

- **Drag-Copy & Smart Paste (`Cmd/Ctrl+V`)**: Paste any selection from Orca Chat or the web directly into the right sidebar to create a rendered GFM card—headings, tables, inline code badges, fenced code blocks, nested checklists, callouts, KaTeX math, `<details>`, and TSV.
- **Partial Table Recovery**: Even if you drag only a few `<tbody>` rows from the middle of a long table (without its header), Clip Notes automatically turns them into a valid GFM table.
- **1-Click Table MD / CSV & Section Copy**: Copy any table back out as Markdown or RFC 4180 CSV (ready for Excel/Sheets), or hover a heading to copy its entire section.
- **Append Mode, `#tags`, Pins & Undo**: Chain multiple snippets into one note with Append mode, organize with `#tags` and pins, and recover accidental deletes or switch any smart paste back to plain text in one click.
- **Sharded Persistence**: Stores each clip in its own sharded/chunked plugin storage key so large clip libraries stay comfortably under Orca's 64 KiB frame IPC budget (up to 5 MiB total).

---

### 2. Companion `.clip.md` / `.md` Custom Editor

![Companion Clip Notes Markdown editor in Split view with Outline](images/screenshot-2-split-editor.png)

- **Preview / Split / Source Modes (`Cmd/Ctrl+\`)**: Create a new `.clip.md` file from the `+` tab menu, or switch any `.md` / `.markdown` tab to **Clip Notes** from the editor view toggle.
- **Direct Paste in Preview**: Press `Cmd/Ctrl+V` right in Preview mode to append new clips cleanly with your chosen separator (`---`, timestamp heading, or blank line).
- **Table Alignment & Outline**: Align CJK/ASCII Markdown pipe tables in one click, jump via the Outline drawer, and toggle checklists directly in Preview.
- **Safe Concurrent Edits**: Uses 3-way disjoint-range merging with Orca's document session so agent edits to the same file don't clobber unrelated clips, and remembers your view mode, outline, and scroll position across tab switches.

---

### 3. Native Orca Light & Dark Themes

![Clip Notes editor and sidebar in Orca Light mode](images/screenshot-3-light-mode.png)

- Built on Orca's live `--orca-*` theme variables and automatic `orca.locale` detection (English and Korean built in, with OS-aware `Cmd` / `Ctrl` hints for macOS, Windows, and Linux).

---

## Shortcuts

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Smart Paste (HTML / TSV → GFM Markdown) | `Cmd+V` | `Ctrl+V` |
| Plain Text Paste | `Cmd+Shift+V` | `Ctrl+Shift+V` |
| Cycle Preview / Split / Source (Editor) | `Cmd+\` | `Ctrl+\` |
| Undo / Redo (Editor) | `Cmd+Z` / `Cmd+Shift+Z` | `Ctrl+Z` / `Ctrl+Shift+Z` |

---

## Settings

Configure in **Orca Settings → Plugins → Clip Notes** (updates apply live without reloading):

- **Default Editor View**: `Preview`, `Split`, or `Source`
- **Clip Append Separator**: `Horizontal Rule (---)`, `Timestamp Heading`, or `Blank Line Only`
- **Recover Headerless Partial Tables**: Auto-promote partial `<tbody>` drags into GFM tables
- **Convert Tab-Separated Text to Tables**: Auto-convert pasted TSV blocks into GFM tables
- **Strip Chat UI Chrome on Paste**: Remove accidentally selected Copy buttons and visual directives

---

## Permissions & Privacy

Clip Notes runs under Orca's **`sandboxed-ui`** execution profile—no background Node worker, no filesystem access, and no network access:

- `storage:own` — Saves your sidebar clips locally inside Orca's private plugin storage folder.
- `settings:own` — Reads your Clip Notes preferences from Orca Settings.

---

## Development & Verification

```bash
node --check panel.js editor.js lib/clip-store.js lib/html-to-md.js lib/md-render.js lib/md-utils.js lib/i18n.js
node --test tests/converter.test.mjs
orca plugin validate . --json
orca plugin check .
```

---

## License

[MIT](LICENSE)
