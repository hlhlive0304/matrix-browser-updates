import { existsSync, readFileSync, unlinkSync } from 'fs'
import http from 'http'
import https from 'https'
import { join } from 'path'

export const TRANSLATE_SIGNAL_TOKEN = '[MX_ZH]'

const translationCache = new Map<string, string>()
const MAX_CACHE_SIZE = 4000

function setCachedTranslation(src: string, dst: string): void {
  if (translationCache.size >= MAX_CACHE_SIZE) {
    const firstKey = translationCache.keys().next().value
    if (firstKey !== undefined) translationCache.delete(firstKey)
  }
  translationCache.set(src, dst)
}

function postTranslateChunk(chunk: string[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const body = chunk.map((t) => `q=${encodeURIComponent(t)}`).join('&')
    const req = https.request(
      'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=zh-CN',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'Content-Length': Buffer.byteLength(body),
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
        }
      },
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`Translate HTTP ${res.statusCode}`))
          return
        }
        const bufs: Buffer[] = []
        res.on('data', (c: Buffer) => bufs.push(c))
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(bufs).toString('utf8')) as unknown
            if (!Array.isArray(parsed)) {
              reject(new Error('Unexpected translate response structure'))
              return
            }
            const out = parsed.map((entry, idx) => {
              if (Array.isArray(entry) && typeof entry[0] === 'string') {
                return entry[0]
              }
              if (typeof entry === 'string') {
                return entry
              }
              return chunk[idx]
            })
            resolve(out)
          } catch (e) {
            reject(e)
          }
        })
      }
    )

    req.setTimeout(12000, () => req.destroy(new Error('Translate request timeout')))
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

export async function translateBatchToChinese(texts: string[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  const uncached: string[] = []

  for (const raw of texts) {
    const t = raw.trim()
    if (!t) continue
    const hit = translationCache.get(t)
    if (hit !== undefined) {
      result[t] = hit
    } else {
      uncached.push(t)
    }
  }

  const uniqueUncached = Array.from(new Set(uncached))
  if (uniqueUncached.length === 0) return result

  // Split into safe chunks (<= 30 strings and <= 3800 chars per request)
  const chunks: string[][] = []
  let current: string[] = []
  let currentLen = 0

  for (const item of uniqueUncached) {
    if (current.length >= 30 || (current.length > 0 && currentLen + item.length > 3800)) {
      chunks.push(current)
      current = []
      currentLen = 0
    }
    current.push(item)
    currentLen += item.length
  }
  if (current.length > 0) chunks.push(current)

  // Process up to 3 chunks concurrently for fast full-page translation
  const concurrency = 3
  for (let i = 0; i < chunks.length; i += concurrency) {
    const slice = chunks.slice(i, i + concurrency)
    await Promise.all(
      slice.map(async (ch) => {
        try {
          const translated = await postTranslateChunk(ch)
          for (let k = 0; k < ch.length; k++) {
            const dst = translated[k] || ch[k]
            result[ch[k]] = dst
            setCachedTranslation(ch[k], dst)
          }
        } catch {
          // Keep original text on transient error
        }
      })
    )
  }

  return result
}

export function clearStaleDevToolsPortFile(userDataDir: string): void {
  const portFile = join(userDataDir, 'DevToolsActivePort')
  try {
    if (existsSync(portFile)) unlinkSync(portFile)
  } catch {
    // ignore
  }
}

function fetchLocalJson(url: string): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch (e) {
          reject(e)
        }
      })
    })
    req.setTimeout(2500, () => req.destroy(new Error('timeout')))
    req.on('error', reject)
  })
}

function evalInPageWs(wsUrl: string, expression: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let settled = false
    const finish = (err?: Error, val = ''): void => {
      if (settled) return
      settled = true
      try {
        ws.close()
      } catch {
        // ignore
      }
      if (err) reject(err)
      else resolve(val)
    }

    const timer = setTimeout(() => finish(new Error('CDP eval timeout')), 12000)

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true }
        })
      )
    }
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>
        if (msg.id === 1) {
          clearTimeout(timer)
          const resObj = (msg.result as Record<string, unknown>)?.result as
            | Record<string, unknown>
            | undefined
          finish(undefined, resObj?.value !== undefined ? String(resObj.value) : '')
        }
      } catch (e) {
        clearTimeout(timer)
        finish(e instanceof Error ? e : new Error(String(e)))
      }
    }
    ws.onerror = () => {
      clearTimeout(timer)
      finish(new Error('WebSocket error'))
    }
  })
}

export interface DetectedAuthPayload {
  platform: 'youtube' | 'tiktok' | 'facebook'
  accountLabel?: string
  extraPatch?: Record<string, string>
}

const AUTH_PROBE_SCRIPT = `(function() {
  try {
    var host = location.hostname.toLowerCase();
    var path = location.pathname;
    if (host.includes('youtube.com')) {
      if (document.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) return '';
      var hasAvatar = document.querySelector('#avatar-btn, button#avatar-btn, ytcp-entity-selector');
      if (!hasAvatar && !host.startsWith('studio.')) return '';
      var handleLink = document.querySelector('a[href^="/@"]');
      var handle = handleLink ? handleLink.getAttribute('href').split('/')[1] : '';
      return JSON.stringify({ platform: 'youtube', accountLabel: handle || '已登录', extraPatch: handle ? { ytChannelHandle: handle } : {} });
    }
    if (host.includes('tiktok.com')) {
      if (path.includes('/login')) return '';
      if (path.includes('tiktokstudio')) {
        var nameEl = document.querySelector('div[class*="name"], span[class*="name"]');
        return JSON.stringify({ platform: 'tiktok', accountLabel: (nameEl && nameEl.textContent.trim().slice(0, 28)) || '已登录' });
      }
      var profIcon = document.querySelector('[data-e2e="profile-icon"], [data-e2e="nav-profile"]');
      if (!profIcon) return '';
      var profLink = document.querySelector('[data-e2e="nav-profile"][href^="/@"]');
      var tkHandle = profLink ? profLink.getAttribute('href').replace(/^\\//, '').split('?')[0] : '';
      return JSON.stringify({ platform: 'tiktok', accountLabel: tkHandle || '已登录' });
    }
    if (host.includes('facebook.com')) {
      if (path.includes('/login') || document.querySelector('input[name="email"]')) return '';
      var loggedNav = document.querySelector('[aria-label="账号"], [aria-label="Account"], [aria-label="你的个人主页"], [aria-label="Your profile"], [aria-label="发帖"], [aria-label="Create a post"], [role="button"][aria-label*="个人主页"]');
      if (!loggedNav) return '';
      return JSON.stringify({ platform: 'facebook', accountLabel: '已登录' });
    }
  } catch (e) {}
  return '';
})()`

/**
 * Zero-intrusion on-demand page translation & automatic login state detector:
 * 1. Keeps ZERO persistent WebSocket attached during normal browsing.
 * 2. Translates any full page when user clicks [🇨🇳 点击转中文 / 还原].
 * 3. Automatically detects when the user logs into YouTube, TikTok, or Facebook inside the window
 *    and saves the account metadata back to MatrixBrowser Studio with zero manual input!
 */
export function startTranslatorWatcher(
  userDataDir: string,
  onAuthDetected?: (payload: DetectedAuthPayload) => void
): () => void {
  let disposed = false
  let pollTimer: NodeJS.Timeout | null = null
  let tickCounter = 0
  const processingTargets = new Set<string>()
  const probedTargetUrls = new Map<string, string>()

  const translateTarget = async (targetId: string, pageWsUrl: string): Promise<void> => {
    if (processingTargets.has(targetId) || disposed) return
    processingTargets.add(targetId)
    try {
      const rawJson = await evalInPageWs(
        pageWsUrl,
        'typeof window.__mxTakePendingTexts === "function" ? JSON.stringify(window.__mxTakePendingTexts()) : "[]"'
      )
      const texts: string[] = JSON.parse(rawJson || '[]')
      const map = Array.isArray(texts) && texts.length > 0 ? await translateBatchToChinese(texts) : {}
      const mapLiteral = JSON.stringify(map)
      await evalInPageWs(
        pageWsUrl,
        `if (typeof window.__mxApplyTranslatedMap === "function") { window.__mxApplyTranslatedMap(${mapLiteral}); }`
      )
    } catch {
      // ignore closed tab race
    } finally {
      processingTargets.delete(targetId)
    }
  }

  void (async () => {
    const portFile = join(userDataDir, 'DevToolsActivePort')
    for (let i = 0; i < 35; i++) {
      if (disposed) return
      if (existsSync(portFile)) break
      await new Promise((r) => setTimeout(r, 300))
    }
    if (disposed || !existsSync(portFile)) return

    let port = 0
    try {
      const lines = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)
      port = Number(lines[0]?.trim() || 0)
    } catch {
      return
    }
    if (!port) return

    const listUrl = `http://127.0.0.1:${port}/json`
    pollTimer = setInterval(async () => {
      if (disposed) return
      tickCounter++
      const shouldProbeAuth = Boolean(onAuthDetected) && tickCounter % 8 === 0

      try {
        const targets = await fetchLocalJson(listUrl)
        for (const t of targets) {
          if (t.type !== 'page' || typeof t.webSocketDebuggerUrl !== 'string') continue
          const tid = String(t.id)
          const title = typeof t.title === 'string' ? t.title : ''
          const url = typeof t.url === 'string' ? t.url : ''

          if (title.includes(TRANSLATE_SIGNAL_TOKEN)) {
            void translateTarget(tid, t.webSocketDebuggerUrl)
            continue
          }

          if (
            shouldProbeAuth &&
            !processingTargets.has(tid) &&
            /\b(youtube\.com|tiktok\.com|facebook\.com)\b/i.test(url) &&
            probedTargetUrls.get(tid) !== url
          ) {
            probedTargetUrls.set(tid, url)
            void (async () => {
              try {
                const raw = await evalInPageWs(t.webSocketDebuggerUrl as string, AUTH_PROBE_SCRIPT)
                if (raw) {
                  const parsed = JSON.parse(raw) as DetectedAuthPayload
                  if (parsed && parsed.platform) {
                    onAuthDetected?.(parsed)
                  }
                }
              } catch {
                // ignore
              }
            })()
          }
        }
      } catch {
        // ignore transient poll failure
      }
    }, 380)
  })()

  return () => {
    disposed = true
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }
}
