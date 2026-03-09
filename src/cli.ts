#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crawl, crawlSite } from './crawler.js'
import { htmlToText } from './html-to-text.js'
import type { CrawlOptions, CrawlResult } from './types.js'

const args = process.argv.slice(2)
const urlIndex = args.findIndex((a: string) => !a.startsWith('--'))
const url = urlIndex >= 0 ? args[urlIndex] : undefined
const rest = urlIndex >= 0 ? args.slice(urlIndex + 1) : args

function parseBool(val: string | undefined): boolean {
  if (val === undefined) return true
  return val === '1' || val.toLowerCase() === 'true' || val === 'yes'
}

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`
  const withEquals = args.find((a) => a.startsWith(prefix))
  if (withEquals) return withEquals.slice(prefix.length)
  const i = args.indexOf(`--${name}`)
  if (i === -1) return undefined
  const next = args[i + 1]
  return next && !next.startsWith('--') ? next : undefined
}

function getArgNumber(name: string, fallback: number): number {
  const v = getArg(name)
  if (v === undefined) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** Build a safe filename from a URL path (no extension). */
function urlToSlug(url: string): string {
  try {
    const u = new URL(url)
    let path = (u.pathname + u.search).replace(/^\//, '').replace(/\/$/g, '') || 'index'
    path = path.replace(/[\\/:*?"<>|]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
    return path.slice(0, 200) || 'index'
  } catch {
    return 'index'
  }
}

/** Return a unique filename (with .txt) for this URL within used set. */
function uniqueFilenameForUrl(url: string, used: Set<string>): string {
  let base = urlToSlug(url)
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-')
  let name = safe(base) + '.txt'
  let n = 0
  while (used.has(name)) {
    n += 1
    name = safe(base) + `-${n}.txt`
  }
  used.add(name)
  return name
}

async function main(): Promise<void> {
  const urls: string[] = url ? [url] : rest.filter((a: string) => a.startsWith('http') || !a.startsWith('--'))
  if (urls.length === 0) {
    console.error(`
Usage: npm run crawl -- <url> [options]
   or:  npx tsx src/cli.ts <url> [options]

Options:
  (default)                 One URL = full-site crawl; multiple URLs = crawl that list only
  --single                  Crawl only the given page(s), no discovery (no sitemap/path extraction)
  --all                     Same as default for one URL (discover + crawl all same-domain pages)
  --max-pages=500           Max pages when doing full-site crawl (default: 500)
  --headless=true|false     Run browser in background (default: true)
  --wait=2000               Ms to wait after load (default: 2000)
  --timeout=30000           Ms to wait for Cloudflare challenge (default: 30000)
  --no-headless             Same as --headless=false (visible browser)
  --block-images            Block images to speed up
  --proxy=host:port         HTTP proxy server
  --out=file.html           Write first result HTML to file (optional)

Examples:
  npm run crawl -- https://example.com
  npm run crawl -- https://example.com --all
  npm run crawl -- https://example.com --all --max-pages=100
  npm run crawl -- https://example.com --no-headless --wait=3000
`)
    process.exit(1)
  }

  const headless = !args.includes('--no-headless') && parseBool(getArg('headless'))
  const singlePageOnly = args.includes('--single')
  const crawlAll = args.includes('--all') || (urls.length === 1 && !singlePageOnly)
  const maxPages = getArgNumber('max-pages', 500)

  const options: CrawlOptions = {
    urls: crawlAll ? urls[0]! : urls,
    headless,
    waitAfterLoad: getArgNumber('wait', 2000),
    challengeTimeout: getArgNumber('timeout', 30_000),
    blockImages: args.includes('--block-images'),
    proxy: getArg('proxy'),
    maxPages,
  }

  const outFile = getArg('out')
  const projectRoot = process.cwd()
  const domainDirs = new Map<string, { dir: string; usedFilenames: Set<string> }>()
  let htmlWritten = false

  const optionsWithLogging: CrawlOptions = {
    ...options,
    onSitemapDiscovered(count: number) {
      console.log(`\nDiscovered ${count} URL(s) from sitemap.`)
    },
    onPathLikeUrls(urls: string[]) {
      const unique = [...new Set(urls)]
      console.log(`\n  extractPathLikeUrls: ${unique.length} path-like URL(s)`)
      unique.slice(0, 50).forEach((u) => console.log(`    ${u}`))
      if (unique.length > 50) console.log(`    ... and ${unique.length - 50} more`)
    },
    onPageStart(url: string, index: number, total: number) {
      console.log(`\n[${index}/${total}] Crawling ${url} ...`)
    },
    onPageComplete(r: CrawlResult, index: number, total: number) {
      if (r.success) {
        console.log(
          `  → ${r.statusCode} OK in ${(r.durationMs / 1000).toFixed(1)}s | Title: ${r.title ?? '(none)'}`
        )
        if (r.html) {
          const len = r.html.length
          console.log(`  → HTML length: ${len.toLocaleString()} chars`)
          if (outFile && !htmlWritten) {
            writeFileSync(outFile, r.html, 'utf-8')
            console.log(`  → Wrote HTML to ${outFile}`)
            htmlWritten = true
          }
          let hostname: string
          try {
            hostname = new URL(r.url).hostname.replace(/\./g, '-')
          } catch {
            hostname = 'crawled'
          }
          const folderName = `crawled-${hostname}`
          const dir = join(projectRoot, folderName)
          if (!domainDirs.has(hostname)) {
            mkdirSync(dir, { recursive: true })
            domainDirs.set(hostname, { dir, usedFilenames: new Set<string>() })
          }
          const { dir: domainDir, usedFilenames } = domainDirs.get(hostname)!
          const filename = uniqueFilenameForUrl(r.url, usedFilenames)
          const textContent =
            `URL: ${r.url}\nTitle: ${r.title ?? '(none)'}\nStatus: ${r.statusCode} | Fetched in ${r.durationMs}ms\n${'='.repeat(80)}\n\n` +
            htmlToText(r.html)
          const textPath = join(domainDir, filename)
          writeFileSync(textPath, textContent, 'utf-8')
          console.log(`  → Saved ${filename}`)
        }
        if (r.links !== undefined) {
          const n = r.links.length
          const totalHint = r.rawLinkCount !== undefined ? ` (${r.rawLinkCount} total on page)` : ''
          console.log(`  → Found ${n} same-domain link(s)${totalHint}${n === 0 && !totalHint ? ' (try --wait=10000 or site may use client-side routing)' : ''}`)
        }
      } else {
        console.error(`  → FAILED: ${r.error}`)
      }
    },
  }

  const useCrawlSite = crawlAll && urls.length === 1
  const results = useCrawlSite
    ? await crawlSite(urls[0]!, optionsWithLogging)
    : await crawl(optionsWithLogging)

  for (const [hostname, { dir, usedFilenames }] of domainDirs) {
    console.log(`\nSaved ${usedFilenames.size} page(s) to ${dir}/`)
  }

  const failed = results.filter((r) => !r.success).length
  console.log(`\nDone: ${results.length - failed}/${results.length} page(s) succeeded.\n`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
