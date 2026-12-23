// Privacy helpers shared by the GitHub filing path, the state store and any
// diagnostic that is persisted or sent off the machine.
//
// Two different jobs live here:
//
//   * `scrubText` / `scrubDiagnostic` / `scrubDeep` — best-effort *redaction*.
//     They replace local paths, file URLs, ~ paths, UUIDs and URL userinfo with
//     opaque placeholders while leaving ordinary prose, Markdown tables and
//     normal https URLs alone. Nothing here ever throws for odd input.
//
//   * `containsSensitivePath` — a deliberately *conservative* detector used as
//     the last line of defence before a network request. A false positive only
//     blocks an automatic filing (the draft still works); a false negative
//     would leak the user's machine, so it errs on the side of flagging.
//
// Path shapes covered:
//   Windows drive paths   C:\Users\Jane Doe\My Documents\file.txt, C:/...
//   UNC / extended paths  \\server\share\file, \\?\C:\...
//   POSIX local roots     /Users/..., /home/..., /root/..., /private/...,
//                         /var/folders/..., /var/tmp/..., /Volumes/..., /tmp/...
//   file URLs             file:///C:/..., file:///home/..., file://server/share
//   home-relative paths   ~/.ssh/id_rsa, ~\AppData
//   bare Windows profile  Users\Bob\...
//   UUIDs                 session / request ids
//   URL userinfo          https://user:secret@host/... (userinfo is removed)
//
// Normal `https://github.com/owner/repo/issues/1`, Markdown tables, relative
// paths such as `lib/index.js`, version ranges and plain prose are preserved.

const PATH_TOKEN = '<path>'
const ID_TOKEN = '<id>'
const DEFAULT_DIAGNOSTIC_MAX = 500
const MAX_DEEP_DEPTH = 12

// POSIX roots that unambiguously identify a local filesystem location. The
// lookbehind in SENSITIVE_START keeps URLs (`example.com/home/docs`) and
// relative paths (`pkg/lib/...`) out.
const POSIX_ROOTS = [
  'Users',
  'home',
  'root',
  'private',
  'var\\/folders',
  'var\\/tmp',
  'var\\/log',
  'var\\/lib',
  'var\\/run',
  'var\\/spool',
  'var\\/root',
  'Volumes',
  'tmp',
  'opt',
  'srv',
  'mnt',
  'media',
  'run\\/user',
  'Library',
  'Applications',
  'System',
  'etc',
  'usr',
].join('|')

// One alternation of "something that starts a local path or private URL".
// Order matters: `file://` must win over the drive letter inside it.
const SENSITIVE_START = new RegExp(
  'file:\\/\\/' +
    '|(?<![A-Za-z0-9_])[A-Za-z]:[\\\\/]' +
    '|\\\\\\\\[^\\\\/\\s"\'`<>\\r\\n|]+\\\\' +
    '|(?<![A-Za-z0-9_.\\/\\\\-])\\/(?:' + POSIX_ROOTS + ')\\/' +
    '|(?<![A-Za-z0-9_.:\\/\\\\-])~[\\\\/]' +
    '|(?<![A-Za-z0-9_])Users\\\\',
  'gi',
)

// Characters that can never be part of a path token. `|` is included so a path
// inside a Markdown table cell cannot eat the column separator. Parentheses
// stay inside a chunk (`Program Files (x86)\Vendor`); unbalanced closers are
// removed by trimPathEnd afterwards.
const HARD_STOP = new Set(['"', "'", '`', '<', '>', '\r', '\n', '|'])
const BOUNDARY = new Set([...HARD_STOP, ')', ']', '}'])
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?'])

function isWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v'
}

function isInlineSpace(ch) {
  return ch === ' ' || ch === '\t'
}

/** End of a whitespace-free token. */
function consumeChunk(text, pos) {
  while (pos < text.length) {
    const ch = text[pos]
    if (isWhitespace(ch)) break
    if (HARD_STOP.has(ch)) {
      // An apostrophe between word characters (O'Brien) is part of the name,
      // not a closing quote.
      if (ch === "'" && pos > 0 && pos + 1 < text.length
        && /[A-Za-z0-9]/.test(text[pos - 1]) && /[A-Za-z0-9]/.test(text[pos + 1])) {
        pos += 1
        continue
      }
      break
    }
    pos += 1
  }
  return pos
}

/**
 * Trim sentence punctuation and unbalanced closing brackets from the end of a
 * path token. Keeps `(x86)` inside a path and `)` belonging to the prose.
 */
function trimPathEnd(text, start, end) {
  let pos = end
  while (pos > start) {
    const ch = text[pos - 1]
    if (TRAILING_PUNCTUATION.has(ch)) {
      pos -= 1
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      const open = ch === ')' ? '(' : ch === ']' ? '[' : '{'
      const slice = text.slice(start, pos)
      const opens = slice.split(open).length - 1
      const closes = slice.split(ch).length - 1
      if (closes > opens) {
        pos -= 1
        continue
      }
    }
    break
  }
  return pos
}

/** True when the text right after `pos` (skipping inline spaces) ends the path. */
function isBoundaryAfter(text, pos) {
  let look = pos
  while (look < text.length && isInlineSpace(text[look])) look += 1
  if (look >= text.length) return true
  return BOUNDARY.has(text[look])
}

/**
 * True when the next token is a parenthesised path component such as
 * `(x86)\Vendor\App`: the word before it ("Files") belongs to the path too.
 */
function nextChunkIsParenthesizedPath(text, pos) {
  let look = pos
  while (look < text.length && isInlineSpace(text[look])) look += 1
  if (look >= text.length || text[look] !== '(') return false
  let end = look
  while (end < text.length && !isWhitespace(text[end]) && !HARD_STOP.has(text[end])) end += 1
  return /^\([^()\r\n]{1,24}\)[\\/]/.test(text.slice(look, end))
}

/**
 * True when the path accumulated so far ends in something that already looks
 * like a file name (`report.txt`, `tool.exe`). A trailing space-separated word
 * after a complete file name is prose ("failed", "was"), not another path
 * component, so it must stay in the sentence.
 */
function endsWithFileName(text, start, end) {
  const slice = text.slice(start, end)
  const cut = Math.max(slice.lastIndexOf('\\'), slice.lastIndexOf('/'))
  const segment = cut >= 0 ? slice.slice(cut + 1) : slice
  return /\.[^./\\\s]{1,16}$/.test(segment)
}

/** True when the chunk after `pos` runs directly into the end of the text. */
function nextChunkEndsAtBoundary(text, pos) {
  let look = pos
  while (look < text.length && isInlineSpace(text[look])) look += 1
  if (look >= text.length) return false
  const end = consumeChunk(text, look)
  if (end === look) return false
  return isBoundaryAfter(text, end)
}

/**
 * Scan one path beginning at `start`. `firstPos` is where the first path chunk
 * begins (after the drive/UNC prefix). A space only belongs to the path when
 * the next chunk contains a separator (`Files\My`), is a parenthesised path
 * component (`(x86)\Vendor`), or ends at a hard boundary (`"` / `)` / newline)
 * without the path already ending in a file name. Inside quotes an extra
 * look-ahead keeps multi-word final components (`My Documents`) together.
 * Quoted paths therefore run to their closing quote and keep spaces, while
 * the sentence after a path stays intact.
 */
function scanPath(text, start, firstPos, quoted) {
  let pos = consumeChunk(text, firstPos)
  while (pos < text.length && isInlineSpace(text[pos])) {
    let wsEnd = pos
    while (wsEnd < text.length && isInlineSpace(text[wsEnd])) wsEnd += 1
    // More than one space is prose separation, never part of a path.
    if (wsEnd - pos > 1) break
    const chunkEnd = consumeChunk(text, wsEnd)
    if (chunkEnd === wsEnd) break
    // A closing bracket or sentence punctuation at the end of the chunk belongs
    // to the surrounding prose, not to the path (`...\My App) and ...`).
    const trimmedChunkEnd = trimPathEnd(text, start, chunkEnd)
    if (trimmedChunkEnd <= wsEnd) break
    const chunk = text.slice(wsEnd, trimmedChunkEnd)
    const hasSeparator = /[\\/]/.test(chunk)
    const boundary = isBoundaryAfter(text, trimmedChunkEnd)
    const completeFile = endsWithFileName(text, start, pos)
    const continues = hasSeparator
      || (boundary && !completeFile)
      || nextChunkIsParenthesizedPath(text, trimmedChunkEnd)
      || (quoted === true && !completeFile && nextChunkEndsAtBoundary(text, trimmedChunkEnd))
    if (continues) pos = trimmedChunkEnd
    else break
  }
  return trimPathEnd(text, start, pos)
}

function scannerFor(token) {
  if (/^file:\/\//i.test(token)) return (text, start, quoted) => scanPath(text, start, start, quoted)
  if (/^[A-Za-z]:[\\/]/.test(token)) return (text, start, quoted) => scanPath(text, start, start + 3, quoted)
  if (token.startsWith('\\\\')) return (text, start, quoted) => scanPath(text, start, start + 2, quoted)
  return (text, start, quoted) => scanPath(text, start, start, quoted)
}

function scrubSegment(text, quoted = false) {
  SENSITIVE_START.lastIndex = 0
  let out = ''
  let last = 0
  let match
  while ((match = SENSITIVE_START.exec(text)) !== null) {
    const start = match.index
    const scanner = scannerFor(match[0])
    const end = scanner(text, start, quoted)
    if (end <= start) {
      SENSITIVE_START.lastIndex = start + 1
      continue
    }
    out += text.slice(last, start) + PATH_TOKEN
    last = end
    SENSITIVE_START.lastIndex = end
  }
  return out + text.slice(last)
}

function scrubQuotedSpans(text) {
  // Opening quote must not follow a word character, so apostrophes in prose
  // ("it's", "don't") are never mistaken for quoted spans.
  const quotedSpan = /(?<![\w])(["'`])((?:(?!\1)[^\r\n])*?)\1/g
  return text.replace(quotedSpan, (whole, quote, inner) => {
    SENSITIVE_START.lastIndex = 0
    if (!SENSITIVE_START.test(inner)) return whole
    SENSITIVE_START.lastIndex = 0
    return `${quote}${scrubSegment(inner, true)}${quote}`
  })
}

const USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s?#@]+)@/gi
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

function stripUserinfo(text) {
  return text.replace(USERINFO, '$1')
}

function maskUuids(text) {
  return text.replace(UUID, ID_TOKEN)
}

/**
 * Remove anything that could identify the local machine or a secret embedded
 * in a URL. Used on every string that reaches an issue body, a title, a stored
 * diagnostic or the state file.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function scrubText(value) {
  if (value === null || value === undefined) return ''
  let text = String(value)
  if (!text) return ''
  text = scrubQuotedSpans(text)
  text = scrubSegment(text)
  text = stripUserinfo(text)
  text = maskUuids(text)
  return text.replace(/\s+$/gm, '').trim()
}

/**
 * Conservative, fail-closed detector used right before sending a request.
 * True means "this still looks like it carries a local path, a file URL, a
 * ~ path, URL userinfo or a bare Windows profile path" — the caller must not
 * transmit it.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function containsSensitivePath(value) {
  if (typeof value !== 'string' || !value) return false

  // Any file: URL — even one without a username — is a local path reference.
  if (/file:\/\//i.test(value)) return true
  // Windows drive paths (backslash or forward slash).
  if (/(?<![A-Za-z0-9_])[A-Za-z]:[\\/]/.test(value)) return true
  // UNC paths and extended-length paths (\\server\share, \\?\C:\...).
  if (/\\\\[^\\\s]+\\/.test(value)) return true
  // Home-relative paths.
  if (/(?<![A-Za-z0-9_.:\\/\\-])~[\\/]/.test(value)) return true
  // Windows profile-relative form that survives without a drive letter.
  if (/(?<![A-Za-z0-9_])Users\\[^\s\\]+/.test(value)) return true
  // URL userinfo: a username (and often a password/token) before the host.
  if (/\b[a-z][a-z0-9+.-]*:\/\/[^/\s?#@]+@/i.test(value)) return true

  // Strip ordinary scheme:// URLs (they were checked for userinfo above) so a
  // path segment such as `example.com/home/docs` is not treated as local.
  const withoutUrls = value.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>|)]+/gi, ' ')
  // Deliberately more conservative than scrubText: even a relative-looking
  // `docs/home/page` is flagged here (a false positive only blocks auto-filing
  // and the user can still review/file the draft manually).
  // Require a path boundary before the slash: an absolute POSIX path starts
  // at the beginning, whitespace, quotes, `=`/`:` and similar delimiters, not
  // directly after a filename character or `./`. This keeps real `/home/...`
  // and `/tmp/...` paths fail-closed without flagging benign relative module
  // specifiers such as ./home/index.js, lib/home/x.js or src/usr/local.js.
  if (/(?<![.\w-])\/(?:Users|home|root|private|var\/folders|var\/tmp|var\/log|var\/lib|var\/run|Volumes|tmp|opt|srv|mnt|media|run\/user|Library|Applications|System|etc|usr)\//.test(withoutUrls)) {
    return true
  }
  return false
}

/** Backwards-compatible alias of {@link containsSensitivePath}. */
export const containsLocalPath = containsSensitivePath

function safeString(value) {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  if (value instanceof Error) return value.message || String(value)
  try {
    return String(value)
  } catch {
    return ''
  }
}

/**
 * Scrub a diagnostic line and bound its length. Control characters (other than
 * newline/tab) are flattened so a loader diagnostic cannot corrupt the state
 * file or pretend to be Markdown structure.
 *
 * @param {unknown} value
 * @param {number} [maxLen]
 * @returns {string}
 */
export function scrubDiagnostic(value, maxLen = DEFAULT_DIAGNOSTIC_MAX) {
  const raw = safeString(value)
  if (!raw) return ''
  let text = scrubText(raw)
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
  const limit = Number.isFinite(maxLen) && maxLen > 0 ? Math.floor(maxLen) : DEFAULT_DIAGNOSTIC_MAX
  if (text.length > limit) {
    text = limit > 1 ? `${text.slice(0, limit - 1)}…` : text.slice(0, limit)
  }
  return text
}

/**
 * Recursively scrub every string in a JSON-like value. Keys are preserved;
 * arrays/objects are copied (the input is never mutated); cycles and
 * functions/symbols/bigints are dropped, and very deep structures are cut off.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function scrubDeep(value, state = { seen: new WeakSet(), depth: 0 }) {
  if (typeof value === 'string') return /** @type {any} */ (scrubText(value))
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return /** @type {any} */ (new Date(value.getTime()))
  if (state.depth >= MAX_DEEP_DEPTH) return /** @type {any} */ (null)
  if (state.seen.has(value)) return /** @type {any} */ (null)
  state.seen.add(value)
  try {
    if (Array.isArray(value)) {
      return /** @type {any} */ (
        value.map((item) => {
          const type = typeof item
          if (type === 'function' || type === 'symbol' || type === 'bigint') return null
          return scrubDeep(item, { seen: state.seen, depth: state.depth + 1 })
        })
      )
    }
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      const type = typeof item
      if (type === 'function' || type === 'symbol' || type === 'bigint' || type === 'undefined') continue
      out[key] = scrubDeep(item, { seen: state.seen, depth: state.depth + 1 })
    }
    return /** @type {any} */ (out)
  } finally {
    state.seen.delete(value)
  }
}

export default {
  scrubText,
  containsSensitivePath,
  containsLocalPath,
  scrubDiagnostic,
  scrubDeep,
}
