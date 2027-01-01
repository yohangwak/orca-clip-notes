// Localization helper following window.orca?.locale and OS shortcut conventions.

export function isMacPlatform() {
  if (typeof navigator === 'undefined') return true
  const platform =
    (navigator.userAgentData && navigator.userAgentData.platform) ||
    navigator.platform ||
    navigator.userAgent ||
    ''
  return /mac|iphone|ipad|ipod/i.test(String(platform))
}

export function getModKey(mac = isMacPlatform()) {
  return mac ? 'Cmd' : 'Ctrl'
}

function buildKO(mod) {
  return {
    // Common
    appTitle: 'Clip Notes',
    modKey: mod,
    preview: '미리보기',
    split: '분할',
    source: '마크다운',
    smartPasteOn: '스마트 붙여넣기 켜짐',
    smartPasteOff: '평문 붙여넣기 모드',
    pasteBtn: '붙여넣기',
    formatTables: '표 정렬',
    outline: '목차',
    noHeadings: '제목 없음',
    copyMd: 'MD 복사',
    copyCsv: 'CSV 복사',
    copySection: '섹션 복사',
    copyCode: '복사',
    copied: '복사됨',
    exportMd: '내보내기',
    exportHtml: 'HTML 저장',
    undo: '실행 취소',
    redo: '다시 실행',
    readOnly: '읽기 전용',
    // Paste feedback
    convertedHtml: 'HTML → 마크다운 변환됨',
    convertedTsv: '탭 구분 표 → 마크다운 표 변환됨',
    pastedMarkdown: '마크다운 원문 붙여넣기 완료',
    pastedPlain: '평문으로 붙여넣기 완료',
    switchToPlain: '평문으로 되돌리기',
    statTables: (n) => `표 ${n}`,
    statHeadings: (n) => `제목 ${n}`,
    statCodeBlocks: (n) => `코드블록 ${n}`,
    statInlineCode: (n) => `인라인코드 ${n}`,
    statLists: (n) => `목록 ${n}`,
    // Empty states
    editorEmptyTitle: `여기에 ${mod}+V 로 붙여넣으세요`,
    editorEmptyDesc:
      'Orca 채팅이나 웹에서 원하는 부분(제목·표·부분 표·코드·목록·수식)을 드래그 복사해 붙여넣으면 깨끗한 GFM 마크다운으로 자동 변환됩니다.',
    editorEmptyHint1: `${mod}+V : 스마트 붙여넣기 (HTML / TSV → GFM 마크다운)`,
    editorEmptyHint2: `${mod}+Shift+V : 평문 그대로 붙여넣기`,
    editorEmptyHint3: `${mod}+\\ : 미리보기 / 분할 / 마크다운 모드 전환`,
    previewPasteHint: `미리보기에서도 바로 ${mod}+V 로 아래에 새 클립을 이어 붙일 수 있습니다`,
    // Footer stats
    footerLines: (n) => `${n}줄`,
    footerChars: (n) => `${n.toLocaleString()}자`,
    footerTables: (n) => `표 ${n}개`,
    footerClips: (n) => `클립 ${n}개`,
    // Sidebar panel
    panelTitle: 'Clip Notes',
    panelSubtitle: `채팅 중간 드래그 복사 → 여기 ${mod}+V`,
    newClip: '새 클립',
    appendModeOn: '이어붙이기',
    appendModeOff: '이어붙이기',
    searchPlaceholder: '클립 검색 (#태그, 키워드)...',
    filterAll: '전체',
    filterPinned: '고정됨',
    pin: '고정',
    unpin: '고정 해제',
    edit: '편집',
    done: '완료',
    delete: '삭제',
    confirmDelete: '한 번 더 클릭하면 삭제',
    clipDeleted: '클립이 삭제되었습니다',
    undoAction: '되돌리기',
    storageError: '저장소 동기화에 실패했습니다 (공간 한도를 확인하세요)',
    addTagPlaceholder: '태그 추가 후 Enter',
    untitledClip: '제목 없는 클립',
    loading: '불러오는 중…',
    openError: '문서를 열 수 없습니다. 탭을 닫고 다시 열어 주세요.',
    noMatches: '조건에 맞는 클립이 없습니다',
    changeFilter: '검색어를 지우거나 다른 필터를 선택해 보세요.',
    expand: '클립 펼치기',
    collapse: '클립 접기',
    panelEmptyTitle: '아직 저장된 클립이 없습니다',
    panelEmptyDesc: `채팅에서 표·섹션·코드를 드래그해 ${mod}+C 한 뒤 이 패널 아무 곳에서나 ${mod}+V 하면 원본 서식 그대로 마크다운 카드로 저장됩니다.`,
    pasteHereBox: `클릭 후 ${mod}+V 로 클립`,
    pasteAppended: '마지막 클립에 이어 붙였습니다',
    clipSaved: '새 클립으로 저장됨',
    exportAll: '전체 .md 내보내기',
    tablesFormatted: (n) => (n > 0 ? `표 ${n}개 정렬됨` : '정렬할 표가 없습니다'),
    clipboardReadFailed: `클립보드를 직접 읽지 못했습니다. ${mod}+V 를 눌러 붙여넣으세요.`
  }
}

function buildEN(mod) {
  return {
    appTitle: 'Clip Notes',
    modKey: mod,
    preview: 'Preview',
    split: 'Split',
    source: 'Source',
    smartPasteOn: 'Smart Paste ON',
    smartPasteOff: 'Plain Paste Mode',
    pasteBtn: 'Paste',
    formatTables: 'Align Tables',
    outline: 'Outline',
    noHeadings: 'No headings',
    copyMd: 'Copy MD',
    copyCsv: 'Copy CSV',
    copySection: 'Copy Section',
    copyCode: 'Copy',
    copied: 'Copied',
    exportMd: 'Export .md',
    exportHtml: 'Export HTML',
    undo: 'Undo',
    redo: 'Redo',
    readOnly: 'Read-only',
    convertedHtml: 'Converted HTML → Markdown',
    convertedTsv: 'Converted TSV → Markdown table',
    pastedMarkdown: 'Pasted raw Markdown',
    pastedPlain: 'Pasted as plain text',
    switchToPlain: 'Use Plain Text',
    statTables: (n) => `${n} table${n > 1 ? 's' : ''}`,
    statHeadings: (n) => `${n} heading${n > 1 ? 's' : ''}`,
    statCodeBlocks: (n) => `${n} code block${n > 1 ? 's' : ''}`,
    statInlineCode: (n) => `${n} inline code`,
    statLists: (n) => `${n} list item${n > 1 ? 's' : ''}`,
    editorEmptyTitle: `Press ${mod}+V to clip anything here`,
    editorEmptyDesc:
      'Drag-select any snippet from Orca Chat or the web (tables, partial rows, headings, inline code, code blocks, lists, math) and paste directly into clean GFM Markdown.',
    editorEmptyHint1: `${mod}+V : Smart Paste (HTML / TSV → GFM Markdown)`,
    editorEmptyHint2: `${mod}+Shift+V : Plain Text Paste`,
    editorEmptyHint3: `${mod}+\\ : Cycle Preview / Split / Source`,
    previewPasteHint: `You can press ${mod}+V directly in Preview to append a new clip below`,
    footerLines: (n) => `${n} lines`,
    footerChars: (n) => `${n.toLocaleString()} chars`,
    footerTables: (n) => `${n} table${n === 1 ? '' : 's'}`,
    footerClips: (n) => `${n} clip${n === 1 ? '' : 's'}`,
    panelTitle: 'Clip Notes',
    panelSubtitle: `Drag-copy in Chat → ${mod}+V here`,
    newClip: 'New Clip',
    appendModeOn: 'Append',
    appendModeOff: 'Append',
    searchPlaceholder: 'Search clips (#tag, text)...',
    filterAll: 'All',
    filterPinned: 'Pinned',
    pin: 'Pin',
    unpin: 'Unpin',
    edit: 'Edit',
    done: 'Done',
    delete: 'Delete',
    confirmDelete: 'Click again to delete',
    clipDeleted: 'Clip deleted',
    undoAction: 'Undo',
    storageError: 'Failed to persist to plugin storage (check storage limit)',
    addTagPlaceholder: 'Add tag + Enter',
    untitledClip: 'Untitled Clip',
    loading: 'Loading…',
    openError: 'Could not open this document. Close the tab and reopen it.',
    noMatches: 'No matching clips',
    changeFilter: 'Clear the search or try another filter.',
    expand: 'Expand clip',
    collapse: 'Collapse clip',
    panelEmptyTitle: 'No clips saved yet',
    panelEmptyDesc: `Drag-select any table, section, or code in Orca Chat, press ${mod}+C, then press ${mod}+V anywhere in this panel to save it as clean Markdown.`,
    pasteHereBox: `Click & ${mod}+V to clip`,
    pasteAppended: 'Appended to latest clip',
    clipSaved: 'Saved new clip',
    exportAll: 'Export All .md',
    tablesFormatted: (n) => (n > 0 ? `Aligned ${n} table${n === 1 ? '' : 's'}` : 'No tables to align'),
    clipboardReadFailed: `Direct clipboard read unavailable. Press ${mod}+V to paste.`
  }
}

export function getLocale() {
  const raw =
    (typeof window !== 'undefined' && window.orca && window.orca.locale) ||
    (typeof navigator !== 'undefined' && navigator.language) ||
    'en'
  return String(raw).toLowerCase().startsWith('ko') ? 'ko' : 'en'
}

export function createStrings(locale = getLocale(), mac = isMacPlatform()) {
  const mod = getModKey(mac)
  return locale === 'ko' ? buildKO(mod) : buildEN(mod)
}
