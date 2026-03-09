import type { CrawlOptions, CrawlerConfig } from './types.js'

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export function resolveConfig(options: CrawlOptions): CrawlerConfig {
  return {
    headless: options.headless ?? true,
    challengeTimeout: options.challengeTimeout ?? 30_000,
    waitAfterLoad: options.waitAfterLoad ?? 2_000,
    userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
    viewportWidth: options.viewportWidth ?? 1920,
    viewportHeight: options.viewportHeight ?? 1080,
    proxy: options.proxy,
    extraHeaders: options.extraHeaders ?? {},
    blockImages: options.blockImages ?? false,
    maxRetries: options.maxRetries ?? 2,
  }
}
