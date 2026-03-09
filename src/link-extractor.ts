/** File extensions that are not web pages – skip when discovering links to crawl. */
const SKIP_EXTENSIONS = new Set([
  '.pdf', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.ico', '.bmp',
  '.css', '.js', '.mjs', '.cjs', '.ts', '.map', '.json', '.xml', '.zip', '.tar', '.gz', '.rar', '.7z',
  '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.avi', '.mov', '.m4a', '.flac',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.rss', '.atom', '.yaml', '.yml', '.md', '.txt',
  '.exe', '.dmg', '.pkg', '.rpm', '.deb', '.apk',
  '.php', '.asp', '.aspx', '.cgi',
])

/** Path prefixes that indicate API endpoints – skip when discovering links to crawl. */
const API_PATH_PREFIXES = [
  '/api/', '/api', '/v1/', '/v2/', '/v3/', '/v4/',
  '/graphql', '/rest/', '/services/', '/webhooks/',
  '/oauth/', '/auth/', '/token',
  '/_next/data/', '/__data/', '/_nuxt/',
  '/wp-json/', '/wp-json',  // WordPress REST API (oEmbed, etc.)
]

/** Path segments (last part of path or full path) that are backend/script endpoints, not pages. */
const SKIP_PATH_SEGMENTS = new Set([
  'xmlrpc.php', 'wp-login.php', 'wp-cron.php', 'wp-admin', 'wp-includes',
  'cron.php', 'install.php', 'config.php', 'readme.html', 'license.txt',
  'rsd', 'wlwmanifest', '.well-known',
])

/**
 * Normalize URL: absolute, no hash, optional trailing slash stripped.
 */
export function normalizeUrl(url: string, base: string): string | null {
  try {
    const u = new URL(url, base)
    u.hash = ''
    const path = u.pathname.replace(/\/+$/, '') || '/'
    return `${u.origin}${path}${u.search}`
  } catch {
    return null
  }
}

/** Hostname without optional leading "www." for comparison. */
function hostnameNormalized(url: string): string | null {
  try {
    const h = new URL(url).hostname.toLowerCase()
    return h.startsWith('www.') ? h.slice(4) : h
  } catch {
    return null
  }
}

export function isSameDomain(url: string, baseUrl: string): boolean {
  const a = hostnameNormalized(url)
  const b = hostnameNormalized(baseUrl)
  return a !== null && b !== null && a === b
}

/** Rewrite URL to use the same origin as baseUrl (so we crawl one host, not www + apex). */
export function toSameOrigin(url: string, baseUrl: string): string | null {
  try {
    const u = new URL(url, baseUrl)
    const base = new URL(baseUrl)
    u.protocol = base.protocol
    u.hostname = base.hostname
    u.port = base.port
    return u.href
  } catch {
    return null
  }
}

export function isLikelyPage(url: string): boolean {
  try {
    const u = new URL(url)
    const pathname = u.pathname.toLowerCase()
    const ext = pathname.includes('.') ? pathname.slice(pathname.lastIndexOf('.')) : ''
    if (SKIP_EXTENSIONS.has(ext)) return false
    if (isLikelyApiPath(pathname, u.search)) return false
    return true
  } catch {
    return false
  }
}

/** True if path (and optional search) looks like an API endpoint (not a web page to crawl). */
function isLikelyApiPath(pathname: string, search?: string): boolean {
  const path = pathname.toLowerCase().replace(/\/+$/, '') || '/'
  for (const prefix of API_PATH_PREFIXES) {
    if (path === prefix || path.startsWith(prefix + '/')) return true
  }
  const lastSegment = path.slice(path.lastIndexOf('/') + 1)
  if (SKIP_PATH_SEGMENTS.has(lastSegment)) return true
  if (SKIP_PATH_SEGMENTS.has(lastSegment.split('?')[0]!)) return true
  if (search) {
    const q = search.toLowerCase()
    if (q.includes('callback=') || q.includes('format=json') || q.includes('rsd')) return true
  }
  return false
}

/** True if path looks like a non-page file (has a skip extension). */
function pathHasSkipExtension(pathname: string): boolean {
  const lower = pathname.toLowerCase().replace(/\/+$/, '')
  const lastSegment = lower.slice(lower.lastIndexOf('/') + 1)
  if (!lastSegment.includes('.')) return false
  const ext = lastSegment.slice(lastSegment.lastIndexOf('.'))
  return SKIP_EXTENSIONS.has(ext)
}

/**
 * Extract path-like strings from HTML (e.g. "/our-impact/uba-foundation/special-projects/").
 * Skips paths that look like non-page files (.js, .css, .pdf, etc.).
 */
export function extractPathLikeUrls(html: string, baseUrl: string): string[] {
  const hrefs: string[] = []
  const baseOrigin = (() => {
    try {
      return new URL(baseUrl).origin
    } catch {
      return ''
    }
  })()
  if (!baseOrigin) return hrefs

  const pathLike = /["'](\/(?!\/)[^"']*)["']/g
  let m: RegExpExecArray | null
  while ((m = pathLike.exec(html)) !== null) {
    const raw = (m[1] ?? '').trim()
    if (!raw || raw.length > 500) continue
    if (raw.includes(' ') || raw.includes('\n')) continue
    try {
      const full = new URL(raw, baseUrl).href
      if (!full.startsWith(baseOrigin)) continue
      const pathname = new URL(full).pathname
      if (pathHasSkipExtension(pathname)) continue
      const u = new URL(full)
      if (isLikelyApiPath(u.pathname, u.search)) continue
      hrefs.push(full)
    } catch {
      // skip
    }
  }
  return hrefs
}

/**
 * Filter and normalize hrefs to same-domain page URLs (no hash, no file extensions).
 */
export function sameDomainPageLinks(hrefs: string[], baseUrl: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const href of hrefs) {
    const trimmed = href.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('mailto:') || trimmed.startsWith('tel:') || trimmed.startsWith('javascript:')) continue
    const normalized = normalizeUrl(trimmed, baseUrl)
    if (!normalized || !isSameDomain(normalized, baseUrl) || !isLikelyPage(normalized)) continue
    if (seen.has(normalized)) continue
    seen.add(normalized)
    out.push(normalized)
  }
  return out
}
