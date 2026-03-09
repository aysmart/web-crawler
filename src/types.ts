export interface CrawlOptions {
  /** URL(s) to crawl */
  urls: string | string[]
  /** Run browser in visible (non-headless) mode; often helps bypass strict checks */
  headless?: boolean
  /** Max time in ms to wait for Cloudflare/security challenge to complete */
  challengeTimeout?: number
  /** Time in ms to wait after page load before extracting content */
  waitAfterLoad?: number
  /** User agent string (default: recent Chrome) */
  userAgent?: string
  /** Viewport width */
  viewportWidth?: number
  /** Viewport height */
  viewportHeight?: number
  /** Optional HTTP proxy: "http://user:pass@host:port" */
  proxy?: string
  /** Extra headers to send with requests */
  extraHeaders?: Record<string, string>
  /** Skip loading images to speed up (can help with detection in some cases) */
  blockImages?: boolean
  /** Maximum number of retries per URL on failure */
  maxRetries?: number
  /** When crawling a site, max pages to discover and crawl (default 500) */
  maxPages?: number
  /** Called when starting to crawl a URL */
  onPageStart?: (url: string, index: number, total: number) => void
  /** Called when a page crawl finishes */
  onPageComplete?: (result: CrawlResult, index: number, total: number) => void
  /** Called when URLs are discovered from sitemap (full-site crawl) */
  onSitemapDiscovered?: (count: number) => void
  /** Called with path-like URLs extracted from HTML (for debugging) */
  onPathLikeUrls?: (urls: string[]) => void
}

export interface CrawlResult {
  url: string
  success: boolean
  statusCode?: number
  html?: string
  title?: string
  error?: string
  durationMs: number
  /** Same-domain page links found on the page (when discoverLinks is used) */
  links?: string[]
  /** Total links found on page before same-domain filter (for diagnostics when links is empty) */
  rawLinkCount?: number
}

export interface CrawlerConfig {
  headless: boolean
  challengeTimeout: number
  waitAfterLoad: number
  userAgent: string
  viewportWidth: number
  viewportHeight: number
  proxy?: string
  extraHeaders: Record<string, string>
  blockImages: boolean
  maxRetries: number
}
