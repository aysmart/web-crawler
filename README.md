# Web Crawler (Cloudflare bypass)

A TypeScript web crawler that uses a **real browser** with **stealth plugins** to bypass Cloudflare and similar bot protections. It discovers and crawls entire sites, saves one `.txt` file per page in a folder per domain, and skips API endpoints and static assets.

## Features

- **Cloudflare bypass** – Puppeteer + stealth plugin; optional headful mode and configurable wait/timeout
- **Full-site crawl** – One URL = discover and crawl same-domain pages; links are found on every page (no duplicates)
- **Discovery** – Path-like extraction from HTML, sitemap.xml, DOM links, and initial response HTML
- **Only web pages** – Skips API calls (`/api/`, `/wp-json/`, `/graphql`, etc.), scripts (`.js`, `.css`), media (`.pdf`, images), and backend paths (`.php`, `xmlrpc.php`, etc.)
- **One folder per domain** – Output under `crawled-<hostname>/` with one `.txt` file per page; files are written as each page is crawled

## Prerequisites

- **Node.js 18+**
- Chromium is installed automatically by Puppeteer

## Install

```bash
npm install
```

## Usage

### CLI

**Full-site crawl** (default when you pass a single URL):

```bash
npm run crawl -- https://example.com
```

This discovers same-domain links (from the index, sitemap, and every crawled page), avoids duplicates and non-pages, and saves plain-text content to `crawled-<hostname>/` as each page is fetched.

**Crawl only the given page(s)** (no discovery):

```bash
npm run crawl -- https://example.com --single
```

**Limit how many pages to crawl** (default 500):

```bash
npm run crawl -- https://example.com --max-pages=100
```

**Other options:**

```bash
npm run crawl -- https://example.com --no-headless --wait=5000 --timeout=45000 --block-images
```

| Option              | Description                                                |
|---------------------|------------------------------------------------------------|
| (default)           | One URL = full-site crawl; multiple URLs = crawl that list |
| `--single`          | Crawl only the given URL(s), no link discovery             |
| `--max-pages=500`   | Max pages to crawl in full-site mode                       |
| `--no-headless`     | Show the browser window                                    |
| `--wait=2000`       | Ms to wait after load (default: 2000)                      |
| `--timeout=30000`   | Ms to wait for Cloudflare challenge (default: 30s)         |
| `--block-images`    | Don’t load images                                          |
| `--proxy=host:port` | HTTP proxy                                                 |
| `--out=file.html`   | Save first page’s HTML to this file                        |

### Output

- **Folder:** `crawled-<hostname>/` (e.g. `crawled-www-ubagroup-com/`)
- **Files:** One `.txt` per page; filename from URL path (e.g. `index.txt`, `about-us-who-we-are.txt`)
- **Content:** URL, title, status, and duration at the top; then plain text extracted from the page
- Files are written **as each page is crawled**, so you can watch the folder fill up during a run

### Programmatic

```ts
import { crawl, crawlSite } from './src/index.js'

// Single or list of URLs
const results = await crawl({
  urls: ['https://example.com/page1', 'https://example.com/page2'],
  headless: true,
  waitAfterLoad: 2_000,
})

// Full-site crawl
const results = await crawlSite('https://example.com', {
  headless: true,
  maxPages: 500,
  waitAfterLoad: 2_000,
})
```

## What is skipped

- **API / backend:** `/api/`, `/v1/`, `/graphql`, `/wp-json/`, `/rest/`, `/oauth/`, `/_next/data/`, etc.
- **Scripts & assets:** `.js`, `.css`, `.map`, `.json`, `.xml`, images, fonts, archives
- **Backend scripts:** `.php`, `.asp`, `xmlrpc.php`, `wp-login.php`, `wp-admin`, etc.
- **Query hints:** `callback=`, `format=json`, `rsd`

## Bypass tips

1. **Stealth** – Enabled by default.
2. **Headful** – Use `--no-headless` if you’re still blocked.
3. **Wait** – Increase `--wait` and `--timeout` for slow or JS-heavy sites.
4. **Proxy** – Use `--proxy` or a residential proxy if the site blocks your IP.

## License

MIT
