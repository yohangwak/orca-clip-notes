// Sharded persistent clip store for Orca plugin frames.
// Orca's frame bridge caps ordinary host calls (including storage.set) at 64 KiB,
// while plugin storage allows up to 1,024 keys / 5 MiB total.
// Storing metadata in a compact index key and each clip's body in its own key(s)
// prevents silent 64 KiB truncation/data loss and avoids rewriting every clip on each edit.

export const INDEX_KEY = 'clip_index_v2'
export const LEGACY_STORAGE_KEY = 'clip_notes_v1'
export const LOCAL_FALLBACK_KEY = 'orca_clip_notes_v1'
export const BODY_KEY_PREFIX = 'clip_body_'

// Stay comfortably under Orca's 64 KiB JSON envelope limit (UTF-8 strings + JSON escaping).
export const DEFAULT_MAX_CHUNK_BYTES = 36 * 1024

const encoder = new TextEncoder()

export function utf8ByteLength(str) {
  return encoder.encode(String(str ?? '')).byteLength
}

/**
 * Split a Markdown string into chunks whose JSON-encoded UTF-8 size stays under maxBytes.
 */
export function splitIntoChunks(text, maxBytes = DEFAULT_MAX_CHUNK_BYTES) {
  const str = String(text ?? '')
  if (!str) return ['']

  const chunks = []
  let start = 0
  while (start < str.length) {
    // Fast path when the remaining string fits comfortably
    const rest = str.slice(start)
    if (utf8ByteLength(JSON.stringify(rest)) <= maxBytes) {
      chunks.push(rest)
      break
    }

    // Binary search largest slice whose JSON-encoded UTF-8 byte length <= maxBytes
    let lo = 1
    let hi = Math.min(rest.length, maxBytes)
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      let candidateEnd = mid
      // Avoid splitting a UTF-16 surrogate pair
      const code = rest.charCodeAt(candidateEnd - 1)
      if (code >= 0xd800 && code <= 0xdbff && candidateEnd < rest.length) {
        candidateEnd++
      }
      const slice = rest.slice(0, candidateEnd)
      if (utf8ByteLength(JSON.stringify(slice)) <= maxBytes) {
        lo = candidateEnd
      } else {
        hi = mid - 1
      }
    }

    let cut = Math.max(1, lo)
    const lastCode = rest.charCodeAt(cut - 1)
    if (lastCode >= 0xd800 && lastCode <= 0xdbff && cut < rest.length) {
      cut++
    }
    chunks.push(rest.slice(0, cut))
    start += cut
  }
  return chunks
}

function bodyKey(id, chunkIdx = 0, totalChunks = 1) {
  return totalChunks <= 1 ? `${BODY_KEY_PREFIX}${id}` : `${BODY_KEY_PREFIX}${id}_${chunkIdx}`
}

function toMeta(clip, chunkCount) {
  return {
    id: String(clip.id),
    title: String(clip.title || ''),
    tags: Array.isArray(clip.tags) ? clip.tags.map(String) : [],
    pinned: Boolean(clip.pinned),
    createdAt: Number(clip.createdAt) || Date.now(),
    updatedAt: Number(clip.updatedAt) || Date.now(),
    chunks: chunkCount
  }
}

function sanitizeClip(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null
  const now = Date.now()
  return {
    id: String(raw.id),
    title: String(raw.title || ''),
    markdown: String(raw.markdown || ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    pinned: Boolean(raw.pinned),
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || now
  }
}

/**
 * Create a clip store backed by an Orca host storage adapter + optional localStorage fallback.
 */
export function createClipStore({
  hostStorage = null,
  localFallback = null,
  maxChunkBytes = DEFAULT_MAX_CHUNK_BYTES
} = {}) {
  const previousChunkCounts = new Map() // clipId -> number of stored chunks

  function readLocalFallback() {
    if (!localFallback) return []
    try {
      const raw = localFallback.getItem(LOCAL_FALLBACK_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed.map(sanitizeClip).filter(Boolean) : []
    } catch {
      return []
    }
  }

  function writeLocalFallback(clips) {
    if (!localFallback) return
    try {
      localFallback.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(clips))
    } catch {
      // Ignore localStorage quota errors
    }
  }

  async function writeClipBody(clip) {
    if (!hostStorage) return 1
    const chunks = splitIntoChunks(clip.markdown || '', maxChunkBytes)
    const prevCount = previousChunkCounts.get(clip.id) || 0

    for (let i = 0; i < chunks.length; i++) {
      await hostStorage.set(bodyKey(clip.id, i, chunks.length), chunks[i])
    }

    // Clean up obsolete keys if chunk count changed (e.g., 1 -> N or N -> 1 or shrunk)
    if (prevCount === 1 && chunks.length > 1) {
      await hostStorage.delete(bodyKey(clip.id, 0, 1)).catch(() => {})
    } else if (prevCount > 1 && chunks.length === 1) {
      for (let i = 0; i < prevCount; i++) {
        await hostStorage.delete(bodyKey(clip.id, i, prevCount)).catch(() => {})
      }
    } else if (prevCount > chunks.length) {
      for (let i = chunks.length; i < prevCount; i++) {
        await hostStorage.delete(bodyKey(clip.id, i, prevCount)).catch(() => {})
      }
    }

    previousChunkCounts.set(clip.id, chunks.length)
    return chunks.length
  }

  async function deleteClipBody(id) {
    if (!hostStorage) return
    const prevCount = previousChunkCounts.get(id) || 1
    if (prevCount <= 1) {
      await hostStorage.delete(bodyKey(id, 0, 1)).catch(() => {})
    } else {
      for (let i = 0; i < prevCount; i++) {
        await hostStorage.delete(bodyKey(id, i, prevCount)).catch(() => {})
      }
    }
    previousChunkCounts.delete(id)
  }

  async function writeIndex(clips) {
    if (!hostStorage) return
    const metas = clips.map((c) => toMeta(c, previousChunkCounts.get(c.id) || 1))
    await hostStorage.set(INDEX_KEY, { version: 2, clips: metas })
  }

  async function load() {
    previousChunkCounts.clear()

    if (hostStorage) {
      try {
        const index = await hostStorage.get(INDEX_KEY)
        if (index && index.version === 2 && Array.isArray(index.clips)) {
          const loaded = []
          for (const meta of index.clips) {
            if (!meta || !meta.id) continue
            const chunkCount = Math.max(1, Number(meta.chunks) || 1)
            const parts = []
            for (let i = 0; i < chunkCount; i++) {
              const part = await hostStorage.get(bodyKey(meta.id, i, chunkCount))
              if (typeof part === 'string') parts.push(part)
            }
            previousChunkCounts.set(meta.id, chunkCount)
            loaded.push({
              id: String(meta.id),
              title: String(meta.title || ''),
              markdown: parts.join(''),
              tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
              pinned: Boolean(meta.pinned),
              createdAt: Number(meta.createdAt) || Date.now(),
              updatedAt: Number(meta.updatedAt) || Date.now()
            })
          }
          writeLocalFallback(loaded)
          return { clips: loaded, migrated: false, error: null }
        }

        // Migrate legacy single-key storage (clip_notes_v1) or localStorage if v2 index is absent
        const legacy = await hostStorage.get(LEGACY_STORAGE_KEY)
        const legacyClips = Array.isArray(legacy) ? legacy.map(sanitizeClip).filter(Boolean) : []
        const localClips = readLocalFallback()
        // If localStorage has newer/more clips because legacy single-key hit the 64 KiB cap, merge by id
        const mergedMap = new Map()
        for (const c of legacyClips) mergedMap.set(c.id, c)
        for (const c of localClips) {
          const existing = mergedMap.get(c.id)
          if (!existing || c.updatedAt > existing.updatedAt) {
            mergedMap.set(c.id, c)
          }
        }
        const migratedClips = Array.from(mergedMap.values())
        if (migratedClips.length > 0) {
          for (const c of migratedClips) {
            await writeClipBody(c)
          }
          await writeIndex(migratedClips)
          if (Array.isArray(legacy)) {
            await hostStorage.delete(LEGACY_STORAGE_KEY).catch(() => {})
          }
          writeLocalFallback(migratedClips)
          return { clips: migratedClips, migrated: true, error: null }
        }
        return { clips: [], migrated: false, error: null }
      } catch (error) {
        return { clips: readLocalFallback(), migrated: false, error }
      }
    }

    return { clips: readLocalFallback(), migrated: false, error: null }
  }

  async function saveClip(clip, allClips) {
    writeLocalFallback(allClips)
    if (!hostStorage) return { ok: true, error: null }
    try {
      await writeClipBody(clip)
      await writeIndex(allClips)
      return { ok: true, error: null }
    } catch (error) {
      return { ok: false, error }
    }
  }

  async function saveIndexOnly(allClips) {
    writeLocalFallback(allClips)
    if (!hostStorage) return { ok: true, error: null }
    try {
      await writeIndex(allClips)
      return { ok: true, error: null }
    } catch (error) {
      return { ok: false, error }
    }
  }

  async function deleteClip(id, remainingClips) {
    writeLocalFallback(remainingClips)
    if (!hostStorage) return { ok: true, error: null }
    try {
      await deleteClipBody(id)
      await writeIndex(remainingClips)
      return { ok: true, error: null }
    } catch (error) {
      return { ok: false, error }
    }
  }

  return {
    load,
    saveClip,
    saveIndexOnly,
    deleteClip
  }
}

/**
 * Build a hostStorage adapter for Orca plugin frames.
 */
export function createOrcaHostStorageAdapter(orcaObj = typeof window !== 'undefined' ? window.orca : null) {
  if (!orcaObj) return null
  if (orcaObj.storage && typeof orcaObj.storage.get === 'function' && typeof orcaObj.storage.set === 'function') {
    return {
      get: (key) => orcaObj.storage.get(key),
      set: (key, value) => orcaObj.storage.set(key, value),
      delete: (key) => orcaObj.storage.delete(key)
    }
  }
  if (orcaObj.host && typeof orcaObj.host.has === 'function' && orcaObj.host.has('storage.get')) {
    return {
      async get(key) {
        const res = await orcaObj.host.call('storage.get', { key })
        return res ? res.value : null
      },
      async set(key, value) {
        await orcaObj.host.call('storage.set', { key, value })
      },
      async delete(key) {
        await orcaObj.host.call('storage.delete', { key })
      }
    }
  }
  return null
}
