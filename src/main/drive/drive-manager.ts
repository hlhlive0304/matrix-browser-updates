import { createServer, type Server } from 'http'
import { createHash, randomBytes } from 'crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'fs'
import { join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { net, safeStorage, shell } from 'electron'
import type {
  DriveDownloadProgress,
  DriveFileItem,
  DriveListResult,
  DriveStatus,
  PublishTask
} from '@shared/types'

const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'openid',
  'email'
].join(' ')

const FOLDER_MIME = 'application/vnd.google-apps.folder'
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut'

/** Files younger than this are never auto-cleaned (the user may not have created the publish task yet) */
const CACHE_MIN_AGE_MS = 2 * 60 * 60 * 1000

interface StoredAuth {
  clientId?: string
  /** encrypted (safeStorage) or plain, see `enc` */
  clientSecret?: string
  refreshToken?: string
  email?: string
  displayName?: string
  autoCleanCache?: boolean
  enc?: boolean
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120) || 'file'
}

function escapeQuery(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export class DriveManager {
  private readonly cacheDir: string
  private readonly authPath: string
  private auth: StoredAuth
  private accessToken?: { token: string; expiresAt: number }
  private lastError?: string
  private connecting?: { server: Server }

  constructor(
    dataDir: string,
    private readonly onProgress: (p: DriveDownloadProgress) => void
  ) {
    this.cacheDir = join(dataDir, 'drive-cache')
    this.authPath = join(dataDir, 'drive-auth.json')
    mkdirSync(this.cacheDir, { recursive: true })
    this.auth = this.loadAuth()
  }

  // ---------- persistence ----------

  private canEncrypt(): boolean {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  }

  private encode(v: string): string {
    return this.canEncrypt() ? safeStorage.encryptString(v).toString('base64') : v
  }

  private decode(v: string | undefined, enc: boolean | undefined): string | undefined {
    if (!v) return undefined
    if (!enc) return v
    try {
      return safeStorage.decryptString(Buffer.from(v, 'base64'))
    } catch {
      return undefined
    }
  }

  private loadAuth(): StoredAuth {
    try {
      if (existsSync(this.authPath)) {
        return JSON.parse(readFileSync(this.authPath, 'utf8')) as StoredAuth
      }
    } catch {
      // corrupted file → start over
    }
    return { autoCleanCache: true }
  }

  private saveAuth(): void {
    writeFileSync(this.authPath, JSON.stringify(this.auth, null, 2), 'utf8')
  }

  private get clientSecret(): string | undefined {
    return this.decode(this.auth.clientSecret, this.auth.enc)
  }

  private get refreshToken(): string | undefined {
    return this.decode(this.auth.refreshToken, this.auth.enc)
  }

  // ---------- status / config ----------

  getStatus(): DriveStatus {
    return {
      configured: Boolean(this.auth.clientId && this.auth.clientSecret),
      connected: Boolean(this.refreshToken),
      email: this.auth.email,
      displayName: this.auth.displayName,
      autoCleanCache: this.auth.autoCleanCache !== false,
      cacheBytes: this.getCacheBytes(),
      clientId: this.auth.clientId,
      error: this.lastError
    }
  }

  saveClient(clientId: string, clientSecret: string): DriveStatus {
    const id = clientId.trim()
    const secret = clientSecret.trim()
    if (!id || !secret) throw new Error('请同时填写 OAuth 客户端 ID 和客户端密钥')
    const changed = id !== this.auth.clientId || secret !== this.clientSecret
    this.auth.enc = this.canEncrypt()
    this.auth.clientId = id
    this.auth.clientSecret = this.encode(secret)
    if (changed) {
      // a different OAuth client invalidates the old refresh token
      this.auth.refreshToken = undefined
      this.auth.email = undefined
      this.auth.displayName = undefined
      this.accessToken = undefined
    }
    this.lastError = undefined
    this.saveAuth()
    return this.getStatus()
  }

  setAutoClean(on: boolean): DriveStatus {
    this.auth.autoCleanCache = on
    this.saveAuth()
    return this.getStatus()
  }

  disconnect(): DriveStatus {
    this.auth.refreshToken = undefined
    this.auth.email = undefined
    this.auth.displayName = undefined
    this.accessToken = undefined
    this.lastError = undefined
    this.saveAuth()
    return this.getStatus()
  }

  // ---------- OAuth (system browser + loopback + PKCE) ----------

  async connect(): Promise<DriveStatus> {
    const clientId = this.auth.clientId
    const clientSecret = this.clientSecret
    if (!clientId || !clientSecret) {
      throw new Error('请先保存 OAuth 客户端 ID 和密钥')
    }
    if (this.connecting) {
      this.connecting.server.close()
      this.connecting = undefined
    }

    const verifier = b64url(randomBytes(48))
    const challenge = b64url(createHash('sha256').update(verifier).digest())
    const state = b64url(randomBytes(16))

    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>(
      (resolve, reject) => {
        const server = createServer((req, res) => {
          const url = new URL(req.url || '/', 'http://127.0.0.1')
          if (url.pathname !== '/') {
            res.writeHead(404).end()
            return
          }
          const err = url.searchParams.get('error')
          const gotCode = url.searchParams.get('code')
          const gotState = url.searchParams.get('state')
          const ok = !err && gotCode && gotState === state
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            `<!doctype html><meta charset="utf-8"><title>MatrixBrowser</title><body style="font-family:system-ui,'Microsoft YaHei';background:#09090b;color:#e4e4e7;text-align:center;padding-top:15vh"><h2>${
              ok ? '✅ Google Drive 授权成功' : '❌ 授权失败'
            }</h2><p>${ok ? '可以关闭此页面，返回 MatrixBrowser Studio。' : '请返回软件重试。' }</p></body>`
          )
          clearTimeout(timer)
          server.close()
          this.connecting = undefined
          if (ok) {
            const port = (server.address() as { port: number } | null)?.port
            resolve({ code: gotCode as string, redirectUri: `http://127.0.0.1:${port ?? 0}` })
          } else {
            reject(new Error(err ? `Google 授权被拒绝：${err}` : '授权校验失败，请重试'))
          }
        })
        const timer = setTimeout(() => {
          server.close()
          this.connecting = undefined
          reject(new Error('等待 Google 授权超时（3 分钟），请重试'))
        }, 3 * 60 * 1000)

        server.on('error', (e) => {
          clearTimeout(timer)
          reject(e)
        })
        server.listen(0, '127.0.0.1', () => {
          this.connecting = { server }
          const port = (server.address() as { port: number }).port
          const redirect = `http://127.0.0.1:${port}`
          const params = new URLSearchParams({
            client_id: clientId,
            redirect_uri: redirect,
            response_type: 'code',
            scope: SCOPES,
            code_challenge: challenge,
            code_challenge_method: 'S256',
            access_type: 'offline',
            prompt: 'consent',
            state
          })
          void shell.openExternal(`https://accounts.google.com/o/oauth2/v2/auth?${params}`)
        })
      }
    )

    const tokenRes = await net.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      }).toString()
    })
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
      error?: string
      error_description?: string
    }
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(
        `换取令牌失败：${tokenJson.error_description || tokenJson.error || tokenRes.status}`
      )
    }
    if (!tokenJson.refresh_token) {
      throw new Error('Google 未返回 refresh_token，请到 Google 账号「第三方访问权限」移除本应用后重新授权')
    }

    this.auth.enc = this.canEncrypt()
    this.auth.clientSecret = this.encode(clientSecret)
    this.auth.refreshToken = this.encode(tokenJson.refresh_token)
    this.accessToken = {
      token: tokenJson.access_token,
      expiresAt: Date.now() + (tokenJson.expires_in || 3600) * 1000 - 60_000
    }
    this.lastError = undefined

    try {
      const about = await this.api<{ user?: { emailAddress?: string; displayName?: string } }>(
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)'
      )
      this.auth.email = about.user?.emailAddress
      this.auth.displayName = about.user?.displayName
    } catch {
      // non-fatal
    }
    this.saveAuth()
    return this.getStatus()
  }

  private async refreshAccessToken(): Promise<string> {
    const refresh = this.refreshToken
    const clientId = this.auth.clientId
    const clientSecret = this.clientSecret
    if (!refresh || !clientId || !clientSecret) {
      throw new Error('尚未连接 Google Drive，请先在「内核与设置」中授权')
    }
    const res = await net.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refresh,
        grant_type: 'refresh_token'
      }).toString()
    })
    const json = (await res.json()) as {
      access_token?: string
      expires_in?: number
      error?: string
      error_description?: string
    }
    if (!res.ok || !json.access_token) {
      if (json.error === 'invalid_grant') {
        this.auth.refreshToken = undefined
        this.accessToken = undefined
        this.lastError =
          '授权已失效（Google 测试模式下授权 7 天后过期），请重新点击「连接 Google Drive」'
        this.saveAuth()
        throw new Error(this.lastError)
      }
      throw new Error(`刷新 Google 令牌失败：${json.error_description || json.error || res.status}`)
    }
    this.accessToken = {
      token: json.access_token,
      expiresAt: Date.now() + (json.expires_in || 3600) * 1000 - 60_000
    }
    return json.access_token
  }

  private async getToken(): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now()) {
      return this.accessToken.token
    }
    return this.refreshAccessToken()
  }

  private async authedFetch(url: string): Promise<Response> {
    let token = await this.getToken()
    let res = await net.fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (res.status === 401) {
      this.accessToken = undefined
      token = await this.refreshAccessToken()
      res = await net.fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    }
    return res
  }

  private async api<T>(url: string): Promise<T> {
    const res = await this.authedFetch(url)
    if (!res.ok) {
      let msg = String(res.status)
      try {
        const j = (await res.json()) as { error?: { message?: string } }
        msg = j.error?.message || msg
      } catch {
        // ignore
      }
      throw new Error(`Google Drive 请求失败：${msg}`)
    }
    return (await res.json()) as T
  }

  // ---------- browse ----------

  async list(opts: {
    folderId: string
    kind: 'video' | 'images'
    query?: string
    pageToken?: string
  }): Promise<DriveListResult> {
    const mediaMime = opts.kind === 'images' ? "mimeType contains 'image/'" : "mimeType contains 'video/'"
    const typeFilter = `(mimeType='${FOLDER_MIME}' or mimeType='${SHORTCUT_MIME}' or ${mediaMime})`
    const parts: string[] = ['trashed=false', typeFilter]

    const q = opts.query?.trim()
    if (q) {
      parts.push(`name contains '${escapeQuery(q)}'`)
    } else if (opts.folderId === 'sharedWithMe') {
      parts.push('sharedWithMe=true')
    } else {
      parts.push(`'${escapeQuery(opts.folderId || 'root')}' in parents`)
    }

    const params = new URLSearchParams({
      q: parts.join(' and '),
      fields:
        'nextPageToken,files(id,name,mimeType,size,modifiedTime,shortcutDetails(targetId,targetMimeType))',
      orderBy: 'folder,name_natural',
      pageSize: '100',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true'
    })
    if (opts.pageToken) params.set('pageToken', opts.pageToken)

    const json = await this.api<{
      nextPageToken?: string
      files?: Array<{
        id: string
        name: string
        mimeType: string
        size?: string
        modifiedTime?: string
        shortcutDetails?: { targetId?: string; targetMimeType?: string }
      }>
    }>(`https://www.googleapis.com/drive/v3/files?${params}`)

    const files: DriveFileItem[] = []
    for (const f of json.files || []) {
      let id = f.id
      let mime = f.mimeType
      if (f.mimeType === SHORTCUT_MIME) {
        if (!f.shortcutDetails?.targetId || !f.shortcutDetails.targetMimeType) continue
        id = f.shortcutDetails.targetId
        mime = f.shortcutDetails.targetMimeType
        const okTarget =
          mime === FOLDER_MIME ||
          mime.startsWith(opts.kind === 'images' ? 'image/' : 'video/')
        if (!okTarget) continue
      }
      files.push({
        id,
        name: f.name,
        mimeType: mime,
        isFolder: mime === FOLDER_MIME,
        size: f.size ? Number(f.size) : undefined,
        modifiedTime: f.modifiedTime
      })
    }
    return { files, nextPageToken: json.nextPageToken }
  }

  // ---------- download to local cache ----------

  async download(items: Array<{ id: string; name: string; size?: number }>): Promise<string[]> {
    const paths: string[] = []
    for (const item of items) {
      paths.push(await this.downloadOne(item))
    }
    return paths
  }

  private async downloadOne(item: { id: string; name: string; size?: number }): Promise<string> {
    const dest = join(this.cacheDir, `${item.id.slice(0, 10)}_${sanitizeFileName(item.name)}`)
    if (existsSync(dest) && (!item.size || statSync(dest).size === item.size)) {
      // cached copy; refresh mtime so it counts as recently used
      const now = new Date()
      try {
        utimesSync(dest, now, now)
      } catch {
        // ignore
      }
      this.onProgress({
        fileId: item.id,
        name: item.name,
        received: item.size || 0,
        total: item.size || 0,
        done: true
      })
      return dest
    }

    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}?alt=media&supportsAllDrives=true`
    const tmp = `${dest}.part`
    try {
      const res = await this.authedFetch(url)
      if (!res.ok || !res.body) {
        let msg = String(res.status)
        try {
          const j = (await res.json()) as { error?: { message?: string } }
          msg = j.error?.message || msg
        } catch {
          // ignore
        }
        throw new Error(`下载「${item.name}」失败：${msg}`)
      }
      const total = Number(res.headers.get('content-length')) || item.size || 0
      let received = 0
      let lastEmit = 0
      const body = Readable.fromWeb(res.body as never)
      body.on('data', (chunk: Buffer) => {
        received += chunk.length
        const now = Date.now()
        if (now - lastEmit > 250) {
          lastEmit = now
          this.onProgress({ fileId: item.id, name: item.name, received, total, done: false })
        }
      })
      await pipeline(body, createWriteStream(tmp))
      renameSync(tmp, dest)
      this.onProgress({ fileId: item.id, name: item.name, received, total: total || received, done: true })
      return dest
    } catch (err) {
      try {
        rmSync(tmp, { force: true })
      } catch {
        // ignore
      }
      const message = err instanceof Error ? err.message : String(err)
      this.onProgress({ fileId: item.id, name: item.name, received: 0, total: 0, done: true, error: message })
      throw err
    }
  }

  // ---------- cache management ----------

  getCacheBytes(): number {
    let total = 0
    try {
      for (const f of readdirSync(this.cacheDir)) {
        try {
          total += statSync(join(this.cacheDir, f)).size
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
    return total
  }

  /** Remove every cached file (regardless of use). Returns freed bytes. */
  clearCache(): number {
    const before = this.getCacheBytes()
    try {
      for (const f of readdirSync(this.cacheDir)) {
        try {
          rmSync(join(this.cacheDir, f), { force: true, recursive: true })
        } catch {
          // file in use → skip
        }
      }
    } catch {
      // ignore
    }
    return before - this.getCacheBytes()
  }

  /**
   * Delete cached Drive files that no unfinished task still references (and that are not brand new).
   * Failed tasks keep their media so that "retry" keeps working.
   */
  cleanupUnused(tasks: PublishTask[]): number {
    if (this.auth.autoCleanCache === false) return 0
    const keep = new Set<string>()
    for (const t of tasks) {
      if (t.status === 'completed' || t.status === 'cancelled') continue
      for (const p of t.mediaPaths) keep.add(p.toLowerCase())
      if (t.coverPath) keep.add(t.coverPath.toLowerCase())
    }
    let freed = 0
    try {
      for (const f of readdirSync(this.cacheDir)) {
        const full = join(this.cacheDir, f)
        if (keep.has(full.toLowerCase())) continue
        try {
          const st = statSync(full)
          if (Date.now() - st.mtimeMs < CACHE_MIN_AGE_MS) continue
          rmSync(full, { force: true })
          freed += st.size
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
    return freed
  }
}
