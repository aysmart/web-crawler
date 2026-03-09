import puppeteer from 'puppeteer-extra'
import StealthPlugin from 'puppeteer-extra-plugin-stealth'
import type { Browser, Page, HTTPResponse } from 'puppeteer'
import type { CrawlResult, CrawlerConfig } from './types.js'
import { resolveConfig } from './config.js'
import { extractPathLikeUrls, sameDomainPageLinks, toSameOrigin } from './link-extractor.js'
import type { CrawlOptions } from './types.js'

puppeteer.use(StealthPlugin())

const CLOUDFLARE_CHALLENGE_SELECTORS = [
  '#challenge-running',
  '#challenge-body',
  '.cf-browser-verification',
  '#cf-challenge-running',
]

function normalizeUrls(urls: string | string[]): string[] {
  const list = Array.isArray(urls) ? urls : [urls]
  return list.map((u) => (u.startsWith('http') ? u : `https://${u}`))
}

async function waitForCloudflareOrTimeout(
  page: Page,
  timeoutMs: number
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const stillChallenge = await page.evaluate((selectors) => {
      return selectors.some((s) => document.querySelector(s) !== null)
    }, CLOUDFLARE_CHALLENGE_SELECTORS)
    if (!stillChallenge) {
      await new Promise((r) => setTimeout(r, 1500))
      return
    }
    await new Promise((r) => setTimeout(r, 500))
  }
}

async function dismissCookieBanner(page: Page): Promise<void> {
  const buttonTexts = [
    'Accept All',
    'Accept all',
    'Accept',
    'Reject All',
    'Reject all',
    'Allow All',
    'Allow all',
    'OK',
    'I Accept',
    'Agree',
  ]
  try {
    const clicked = await page.evaluate((texts: string[]) => {
      const buttons = document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')
      for (const el of buttons) {
        const label = (el.textContent ?? '').trim()
        if (texts.some((t) => label.toLowerCase().includes(t.toLowerCase()))) {
          ;(el as HTMLElement).click()
          return true
        }
      }
      return false
    }, buttonTexts)
    if (clicked) await new Promise((r) => setTimeout(r, 1500))
  } catch {
    // ignore
  }
}

/** Extract all href values from raw HTML (server-rendered or serialized DOM). */
function extractHrefsFromHtml(html: string, baseUrl: string): string[] {
  const hrefs: string[] = []
  const quoted = /href\s*=\s*["']([^"']+)["']/gi
  const unquoted = /href\s*=\s*([^\s>]+)/gi
  for (const regex of [quoted, unquoted]) {
    let m: RegExpExecArray | null
    while ((m = regex.exec(html)) !== null) {
      const raw = (m[1] ?? '').trim()
      if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('tel:') || raw.startsWith('javascript:')) continue
      try {
        hrefs.push(new URL(raw, baseUrl).href)
      } catch {
        // skip invalid
      }
    }
  }
  return hrefs
}

async function crawlOne(
  browser: Browser,
  url: string,
  config: CrawlerConfig,
  extractLinks: boolean = false,
  options?: CrawlOptions
): Promise<CrawlResult> {
  const start = Date.now()
  let page: Page | null = null

  try {
    page = await browser.newPage()

    await page.setUserAgent(config.userAgent)
    await page.setViewport({
      width: config.viewportWidth,
      height: config.viewportHeight,
      deviceScaleFactor: 1,
      hasTouch: false,
      isLandscape: true,
      isMobile: false,
    })

    if (config.extraHeaders && Object.keys(config.extraHeaders).length > 0) {
      await page.setExtraHTTPHeaders(config.extraHeaders)
    }

    if (config.blockImages) {
      await page.setRequestInterception(true)
      page.on('request', (req) => {
        const resourceType = req.resourceType()
        if (['image', 'media', 'font'].includes(resourceType)) req.abort()
        else req.continue()
      })
    }

    let initialHtml = ''
    const onResponse = async (response: HTTPResponse) => {
      const req = response.request()
      if (req.resourceType() === 'document') {
        try {
          const body = await response.text()
          if (body && body.length > 0) initialHtml = body
        } catch {
          // ignore
        }
      }
    }
    page.on('response', onResponse)

    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: config.challengeTimeout,
    })
    page.off('response', onResponse)
    await new Promise((r) => setTimeout(r, 1000))

    const statusCode = response?.status() ?? 0
    if (statusCode === 403 || statusCode === 503) {
      await waitForCloudflareOrTimeout(page, config.challengeTimeout)
    }

    const waitMs = extractLinks ? config.waitAfterLoad + 5000 : config.waitAfterLoad
    await new Promise((r) => setTimeout(r, waitMs))

    if (extractLinks && page) {
      await dismissCookieBanner(page)
      await new Promise((r) => setTimeout(r, 2000))
      try {
        await page.waitForSelector('a[href]', { timeout: 15000 }).catch(() => null)
      } catch {
        // continue without
      }
      try {
        await page.evaluate(() => {
          window.scrollTo(0, document.body.scrollHeight)
        })
        await new Promise((r) => setTimeout(r, 1500))
        await page.evaluate(() => {
          window.scrollTo(0, 0)
        })
        await new Promise((r) => setTimeout(r, 500))
      } catch {
        // ignore scroll errors
      }
    }

    const html = await page.content()
    const title = await page.title()

    let links: string[] = []
    let rawLinkCount: number | undefined
    if (extractLinks && page) {
      const fromInitialHtml = initialHtml ? extractHrefsFromHtml(initialHtml, url) : []
      let fromPathLike: string[] = []
      try {
        const fromPathLikeInitial = initialHtml ? extractPathLikeUrls(initialHtml, url) : []
        const fromPathLikeCurrent = html ? extractPathLikeUrls(html, url) : []
        fromPathLike = [...new Set([...fromPathLikeInitial, ...fromPathLikeCurrent])]
      } catch (pathErr) {
        console.error('[extractPathLikeUrls] error:', pathErr)
      }
      options.onPathLikeUrls?.(fromPathLike)

      let allHrefs = [...fromInitialHtml, ...fromPathLike]
      const fromCurrentHtml = html ? extractHrefsFromHtml(html, url) : []
      allHrefs = [...allHrefs, ...fromCurrentHtml]
      links = sameDomainPageLinks(allHrefs, url)
      rawLinkCount = allHrefs.length

      try {
        const mainHrefs = await page.evaluate((origin: string) => {
          function collect(root: Document | ShadowRoot): string[] {
            const out: string[] = []
            root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
              const h = a.getAttribute('href')
              if (h && !h.startsWith('#') && !h.startsWith('mailto:') && !h.startsWith('tel:') && !h.startsWith('javascript:')) out.push(a.href)
            })
            root.querySelectorAll('[data-href], [data-link], [data-url]').forEach((el) => {
              const attr = el.getAttribute('data-href') ?? el.getAttribute('data-link') ?? el.getAttribute('data-url')
              if (attr && !attr.startsWith('#')) {
                try {
                  out.push(new URL(attr, origin).href)
                } catch {}
              }
            })
            root.querySelectorAll('*').forEach((el) => {
              if (el.shadowRoot) out.push(...collect(el.shadowRoot))
            })
            return out
          }
          return collect(document)
        }, new URL(url).origin)
        const iframeHrefs: string[] = []
        for (const frame of page.frames()) {
          if (frame === page.mainFrame()) continue
          try {
            const frameLinks = await frame.evaluate(() =>
              Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).map((a) => a.href)
            )
            iframeHrefs.push(...frameLinks)
          } catch {
            // cross-origin or unavailable
          }
        }
        allHrefs = [...allHrefs, ...mainHrefs, ...iframeHrefs]
        rawLinkCount = allHrefs.length
        links = sameDomainPageLinks(allHrefs, url)
      } catch (_err) {
        // keep links from path-like + HTML above
      }
    }

    return {
      url,
      success: true,
      statusCode,
      html,
      title,
      durationMs: Date.now() - start,
      links,
      rawLinkCount,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      url,
      success: false,
      error: message,
      durationMs: Date.now() - start,
    }
  } finally {
    if (page) await page.close().catch(() => {})
  }
}

export async function crawl(options: CrawlOptions): Promise<CrawlResult[]> {
  const config = resolveConfig(options)
  const urls = normalizeUrls(options.urls)

  const launchOptions: Parameters<typeof puppeteer.launch>[0] = {
    headless: config.headless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--disable-gpu',
      '--window-size=1920,1080',
      '--disable-blink-features=AutomationControlled',
    ],
  }

  if (config.proxy) {
    launchOptions.args = launchOptions.args ?? []
    const proxyArg = config.proxy.includes('://') ? config.proxy : `http://${config.proxy}`
    launchOptions.args.push(`--proxy-server=${proxyArg}`)
  }

  const browser = await puppeteer.launch(launchOptions)
  const results: CrawlResult[] = []

  const total = urls.length
  try {
    for (let index = 0; index < urls.length; index++) {
      const url = urls[index]
      options.onPageStart?.(url, index + 1, total)
      let lastResult: CrawlResult | null = null
      for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
        lastResult = await crawlOne(browser, url, config, false)
        if (lastResult.success) break
        if (attempt < config.maxRetries) {
          await new Promise((r) => setTimeout(r, 2000))
        }
      }
      results.push(lastResult!)
      options.onPageComplete?.(lastResult!, index + 1, total)
    }
  } finally {
    await browser.close()
  }

  return results
}

function normalizeUrlForQueue(url: string): string | null {
  try {
    const u = new URL(url)
    u.hash = ''
    const path = u.pathname.replace(/\/+$/, '') || '/'
    return `${u.origin}${path}${u.search}`
  } catch {
    return null
  }
}

/** Parse sitemap XML for <loc> URLs. Handles CDATA and namespaces. */
function parseLocUrlsFromSitemapXml(xml: string, baseUrl: string): string[] {
  const urls: string[] = []
  const locRegex = /<loc\s*>(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/gi
  let m: RegExpExecArray | null
  while ((m = locRegex.exec(xml)) !== null) {
    let raw = (m[1] ?? '').trim()
    if (!raw) continue
    try {
      urls.push(new URL(raw, baseUrl).href)
    } catch {
      // skip
    }
  }
  return urls
}

/** Fetch sitemap(s) via browser and return same-domain page URLs. */
async function getUrlsFromSitemap(
  browser: Browser,
  seedUrl: string,
  config: CrawlerConfig
): Promise<string[]> {
  const base = new URL(seedUrl)
  const origin = base.origin
  const sitemapPaths = ['/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml', '/sitemap/index.xml']
  const allUrls: string[] = []
  const fetchedSitemaps = new Set<string>()

  const fetchAndParse = async (sitemapUrl: string): Promise<string[]> => {
    if (fetchedSitemaps.has(sitemapUrl)) return []
    let page: Page | null = null
    try {
      page = await browser.newPage()
      await page.setUserAgent(config.userAgent)
      const res = await page.goto(sitemapUrl, { waitUntil: 'domcontentloaded', timeout: 20000 })
      if (!res || res.status() !== 200) return []
      fetchedSitemaps.add(sitemapUrl)
      const body = await page.content()
      return parseLocUrlsFromSitemapXml(body, origin)
    } catch {
      return []
    } finally {
      if (page) await page.close().catch(() => {})
    }
  }

  for (const path of sitemapPaths) {
    const sitemapUrl = `${origin}${path}`
    const locs = await fetchAndParse(sitemapUrl)
    if (locs.length === 0) continue
    for (const href of locs) {
      try {
        const u = new URL(href)
        if (u.pathname.endsWith('.xml') || /sitemap/i.test(u.pathname)) {
          const subLocs = await fetchAndParse(href)
          allUrls.push(...subLocs)
        } else {
          allUrls.push(href)
        }
      } catch {
        allUrls.push(href)
      }
    }
    if (allUrls.length > 0) break
  }

  return sameDomainPageLinks(allUrls, seedUrl)
}

/**
 * Crawl an entire website: discover all same-domain pages from the seed URL, then crawl each.
 */
export async function crawlSite(seedUrl: string, options: CrawlOptions): Promise<CrawlResult[]> {
  const config = resolveConfig({ ...options, urls: [seedUrl] })
  const normalizedSeed = normalizeUrlForQueue(seedUrl)
  if (!normalizedSeed) throw new Error(`Invalid seed URL: ${seedUrl}`)

  const maxPages = options.maxPages ?? 500
  const seen = new Set<string>()
  const queue: string[] = [normalizedSeed]
  const results: CrawlResult[] = []

  const launchOptions: Parameters<typeof puppeteer.launch>[0] = {
    headless: config.headless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--disable-gpu',
      '--window-size=1920,1080',
      '--disable-blink-features=AutomationControlled',
    ],
  }

  if (config.proxy) {
    launchOptions.args = launchOptions.args ?? []
    const proxyArg = config.proxy.includes('://') ? config.proxy : `http://${config.proxy}`
    launchOptions.args.push(`--proxy-server=${proxyArg}`)
  }

  const browser = await puppeteer.launch(launchOptions)

  try {
    const queued = new Set<string>(queue)
    const sitemapUrls = await getUrlsFromSitemap(browser, seedUrl, config)
    if (sitemapUrls.length > 0) {
      options.onSitemapDiscovered?.(sitemapUrls.length)
      for (const u of sitemapUrls) {
        const sameOrigin = toSameOrigin(u, seedUrl) ?? u
        const n = normalizeUrlForQueue(sameOrigin)
        if (n && !seen.has(n) && !queued.has(n)) {
          queued.add(n)
          queue.push(n)
        }
      }
    }

    while (queue.length > 0 && results.length < maxPages) {
      const url = queue.shift()!
      queued.delete(url)
      if (seen.has(url)) continue
      seen.add(url) // mark as processed so we don't crawl it again

      options.onPageStart?.(url, results.length + 1, Math.min(seen.size + queue.length, maxPages))
      let lastResult: CrawlResult | null = null
      for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
        lastResult = await crawlOne(browser, url, config, true, options)
        if (lastResult.success) break
        if (attempt < config.maxRetries) {
          await new Promise((r) => setTimeout(r, 2000))
        }
      }
      if (lastResult) {
        results.push(lastResult)
        options.onPageComplete?.(lastResult, results.length, Math.min(seen.size + queue.length, maxPages))

        if (lastResult.success && lastResult.links?.length) {
          for (const link of lastResult.links) {
            const sameOrigin = toSameOrigin(link, seedUrl) ?? link
            const n = normalizeUrlForQueue(sameOrigin)
            if (n && !seen.has(n) && !queued.has(n)) {
              queued.add(n)
              queue.push(n)
            }
          }
        }
      }
    }
  } finally {
    await browser.close()
  }

  return results
}
