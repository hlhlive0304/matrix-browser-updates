import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import type {
  AppSettings,
  BrowserProfile,
  CreateProfileInput,
  FingerprintConfig,
  ProxyConfig,
  PublishTask,
  TaskLogEntry,
  TaskStatus,
  UpdateProfileInput
} from '@shared/types'

const DEFAULT_STARTUP_URLS: Record<string, string[]> = {
  youtube: ['https://www.google.com'],
  tiktok: ['https://www.google.com'],
  facebook: ['https://www.google.com'],
  multi: ['https://www.google.com']
}

export function generateRandomSeed(): number {
  // Positive 31-bit integer between 100,000,000 and 2,147,483,646
  return Math.floor(100_000_000 + Math.random() * 2_000_000_000)
}

export function buildDefaultFingerprint(
  platform = 'multi',
  overrides?: Partial<FingerprintConfig>
): FingerprintConfig {
  const osVersions = ['10.0.22631', '10.0.22621', '10.0.19045']
  const pickedOsVersion = osVersions[Math.floor(Math.random() * osVersions.length)]
  return {
    seed: generateRandomSeed(),
    osPlatform: 'windows',
    osVersion: pickedOsVersion,
    brand: 'Chrome',
    autoMatchIpLocale: true,
    timezone: 'America/New_York',
    language: 'en-US',
    acceptLanguage: 'en-US,en;q=0.9',
    webrtcPolicy: 'proxy_only',
    startupUrls: DEFAULT_STARTUP_URLS[platform] || ['https://www.google.com'],
    ...overrides
  }
}

export class LocalDatabase {
  private db: DatabaseSync
  public readonly dataDir: string

  constructor(dataDir: string) {
    this.dataDir = dataDir
    mkdirSync(dataDir, { recursive: true })
    mkdirSync(join(dataDir, 'profiles'), { recursive: true })
    mkdirSync(join(dataDir, 'kernels'), { recursive: true })

    const dbPath = join(dataDir, 'matrix-browser.sqlite')
    this.db = new DatabaseSync(dbPath)
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proxies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        protocol TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        username TEXT,
        password TEXT,
        last_exit_ip TEXT,
        last_country TEXT,
        last_country_code TEXT,
        last_timezone TEXT,
        last_lang TEXT,
        last_accept_lang TEXT,
        last_latency_ms INTEGER,
        last_checked_at TEXT,
        status TEXT NOT NULL DEFAULT 'untested',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        serial_number INTEGER NOT NULL,
        name TEXT NOT NULL,
        group_name TEXT NOT NULL DEFAULT '默认分组',
        platform TEXT NOT NULL DEFAULT 'youtube',
        account_username TEXT,
        notes TEXT,
        proxy_mode TEXT NOT NULL DEFAULT 'none',
        proxy_id TEXT,
        custom_proxy_json TEXT,
        fingerprint_json TEXT NOT NULL,
        platform_extra_json TEXT NOT NULL DEFAULT '{}',
        last_exit_ip TEXT,
        last_country TEXT,
        last_opened_at TEXT,
        auth_status TEXT NOT NULL DEFAULT 'unknown',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        content_type TEXT NOT NULL,
        media_paths_json TEXT NOT NULL DEFAULT '[]',
        cover_path TEXT,
        platform TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'public',
        scheduled_at TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        waiting_reason TEXT,
        published_url TEXT,
        error_message TEXT,
        logs_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `)

    // Safe non-destructive schema migrations for existing user databases
    const cols = this.db.prepare('PRAGMA table_info(profiles)').all() as Array<{ name: string }>
    const colNames = new Set(cols.map((c) => c.name))
    if (!colNames.has('detected_platforms_json')) {
      this.db.exec("ALTER TABLE profiles ADD COLUMN detected_platforms_json TEXT NOT NULL DEFAULT '[]'")
    }
    if (!colNames.has('detected_accounts_json')) {
      this.db.exec("ALTER TABLE profiles ADD COLUMN detected_accounts_json TEXT NOT NULL DEFAULT '{}'")
    }
  }

  // ==================== Settings ====================

  getSettings(): AppSettings {
    const defaults: AppSettings = {
      maxConcurrentTasks: 2,
      preferredKernel: 'system-chrome',
      customKernelPath: '',
      defaultCheckIpBeforeLaunch: true,
      keepBrowserOpenOnFail: true,
      autoCheckUpdate: true,
      updateManifestUrl: 'hlhlive0304/matrix-browser-updates',
      cloudDriveDir: '',
      dataDir: this.dataDir
    }
    const stmt = this.db.prepare('SELECT value FROM settings WHERE key = ?')
    const row = stmt.get('app_settings') as { value: string } | undefined
    if (!row) return defaults
    try {
      return { ...defaults, ...JSON.parse(row.value), dataDir: this.dataDir }
    } catch {
      return defaults
    }
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    const merged = { ...this.getSettings(), ...partial, dataDir: this.dataDir }
    const stmt = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    stmt.run('app_settings', JSON.stringify(merged))
    return merged
  }

  // ==================== Proxies ====================

  listProxies(): ProxyConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM proxies ORDER BY created_at DESC')
      .all() as Record<string, unknown>[]
    return rows.map((r) => this.mapProxyRow(r))
  }

  getProxy(id: string): ProxyConfig | undefined {
    const row = this.db.prepare('SELECT * FROM proxies WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapProxyRow(row) : undefined
  }

  createProxy(
    input: Omit<ProxyConfig, 'id' | 'status' | 'createdAt'>
  ): ProxyConfig {
    const id = randomUUID()
    const createdAt = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO proxies (id, name, protocol, host, port, username, password, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'untested', ?)`
      )
      .run(
        id,
        input.name,
        input.protocol,
        input.host.trim(),
        Number(input.port),
        input.username || null,
        input.password || null,
        createdAt
      )
    return this.getProxy(id)!
  }

  updateProxyCheck(
    id: string,
    update: Partial<ProxyConfig>
  ): ProxyConfig | undefined {
    const existing = this.getProxy(id)
    if (!existing) return undefined
    const merged = { ...existing, ...update }
    this.db
      .prepare(
        `UPDATE proxies SET
          name = ?, protocol = ?, host = ?, port = ?, username = ?, password = ?,
          last_exit_ip = ?, last_country = ?, last_country_code = ?,
          last_timezone = ?, last_lang = ?, last_accept_lang = ?,
          last_latency_ms = ?, last_checked_at = ?, status = ?
         WHERE id = ?`
      )
      .run(
        merged.name,
        merged.protocol,
        merged.host,
        merged.port,
        merged.username || null,
        merged.password || null,
        merged.lastExitIp || null,
        merged.lastCountry || null,
        merged.lastCountryCode || null,
        merged.lastTimezone || null,
        merged.lastLang || null,
        merged.lastAcceptLang || null,
        merged.lastLatencyMs ?? null,
        merged.lastCheckedAt || null,
        merged.status,
        id
      )
    return this.getProxy(id)
  }

  deleteProxy(id: string): void {
    this.db.prepare("UPDATE profiles SET proxy_mode = 'none', proxy_id = NULL WHERE proxy_id = ?").run(id)
    this.db.prepare('DELETE FROM proxies WHERE id = ?').run(id)
  }

  private mapProxyRow(r: Record<string, unknown>): ProxyConfig {
    return {
      id: String(r.id),
      name: String(r.name),
      protocol: r.protocol as ProxyConfig['protocol'],
      host: String(r.host),
      port: Number(r.port),
      username: r.username ? String(r.username) : undefined,
      password: r.password ? String(r.password) : undefined,
      lastExitIp: r.last_exit_ip ? String(r.last_exit_ip) : undefined,
      lastCountry: r.last_country ? String(r.last_country) : undefined,
      lastCountryCode: r.last_country_code ? String(r.last_country_code) : undefined,
      lastTimezone: r.last_timezone ? String(r.last_timezone) : undefined,
      lastLang: r.last_lang ? String(r.last_lang) : undefined,
      lastAcceptLang: r.last_accept_lang ? String(r.last_accept_lang) : undefined,
      lastLatencyMs: r.last_latency_ms !== null && r.last_latency_ms !== undefined ? Number(r.last_latency_ms) : undefined,
      lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : undefined,
      status: (r.status as ProxyConfig['status']) || 'untested',
      createdAt: String(r.created_at)
    }
  }

  // ==================== Profiles ====================

  listProfiles(): BrowserProfile[] {
    const rows = this.db
      .prepare('SELECT * FROM profiles ORDER BY serial_number DESC')
      .all() as Record<string, unknown>[]
    return rows.map((r) => this.mapProfileRow(r))
  }

  getProfile(id: string): BrowserProfile | undefined {
    const row = this.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapProfileRow(row) : undefined
  }

  getProfileUserDataDir(profileId: string): string {
    const dir = join(this.dataDir, 'profiles', profileId)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  createProfile(input: CreateProfileInput): BrowserProfile {
    const id = randomUUID()
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(serial_number), 0) AS max_sn FROM profiles')
      .get() as { max_sn: number }
    const serialNumber = (maxRow?.max_sn || 0) + 1
    const platform = input.platform || 'multi'
    const fingerprint = buildDefaultFingerprint(platform, input.fingerprint)
    const now = new Date().toISOString()

    this.db
      .prepare(
        `INSERT INTO profiles (
          id, serial_number, name, group_name, platform, account_username, notes,
          proxy_mode, proxy_id, custom_proxy_json, fingerprint_json, platform_extra_json,
          auth_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)`
      )
      .run(
        id,
        serialNumber,
        input.name.trim() || `环境 #${serialNumber}`,
        input.groupName?.trim() || '默认分组',
        platform,
        input.accountUsername?.trim() || null,
        input.notes?.trim() || null,
        input.proxyMode || 'none',
        input.proxyId || null,
        input.customProxy ? JSON.stringify(input.customProxy) : null,
        JSON.stringify(fingerprint),
        JSON.stringify(input.platformExtra || {}),
        now,
        now
      )
    this.getProfileUserDataDir(id)
    return this.getProfile(id)!
  }

  updateProfile(input: UpdateProfileInput): BrowserProfile | undefined {
    const existing = this.getProfile(input.id)
    if (!existing) return undefined

    const mergedFp: FingerprintConfig = input.fingerprint
      ? { ...existing.fingerprint, ...input.fingerprint }
      : existing.fingerprint
    const mergedExtra = input.platformExtra
      ? { ...existing.platformExtra, ...input.platformExtra }
      : existing.platformExtra
    const now = new Date().toISOString()

    this.db
      .prepare(
        `UPDATE profiles SET
          name = ?, group_name = ?, platform = ?, account_username = ?, notes = ?,
          proxy_mode = ?, proxy_id = ?, custom_proxy_json = ?,
          fingerprint_json = ?, platform_extra_json = ?, auth_status = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        input.groupName !== undefined ? input.groupName.trim() : existing.groupName,
        input.platform !== undefined ? input.platform : existing.platform,
        input.accountUsername !== undefined ? input.accountUsername || null : existing.accountUsername || null,
        input.notes !== undefined ? input.notes || null : existing.notes || null,
        input.proxyMode !== undefined ? input.proxyMode : existing.proxyMode,
        input.proxyId !== undefined ? input.proxyId || null : existing.proxyId || null,
        input.customProxy !== undefined
          ? input.customProxy
            ? JSON.stringify(input.customProxy)
            : null
          : existing.customProxy
            ? JSON.stringify(existing.customProxy)
            : null,
        JSON.stringify(mergedFp),
        JSON.stringify(mergedExtra),
        input.authStatus !== undefined ? input.authStatus : existing.authStatus,
        now,
        input.id
      )
    return this.getProfile(input.id)
  }

  recordProfileLaunchMeta(
    id: string,
    meta: { exitIp?: string; country?: string; timezone?: string; lang?: string; acceptLang?: string }
  ): void {
    const existing = this.getProfile(id)
    if (!existing) return
    const fp = { ...existing.fingerprint }
    if (fp.autoMatchIpLocale) {
      if (meta.timezone) fp.timezone = meta.timezone
      if (meta.lang) fp.language = meta.lang
      if (meta.acceptLang) fp.acceptLanguage = meta.acceptLang
    }
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE profiles SET
          last_exit_ip = COALESCE(?, last_exit_ip),
          last_country = COALESCE(?, last_country),
          fingerprint_json = ?,
          last_opened_at = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .run(meta.exitIp || null, meta.country || null, JSON.stringify(fp), now, now, id)
  }

  /**
   * Automatically persist newly discovered logged-in platform & account handle/name when the user signs in
   * inside the manual environment browser window.
   */
  recordDetectedPlatformAuth(
    profileId: string,
    platform: 'youtube' | 'tiktok' | 'facebook',
    accountLabel?: string,
    extraPatch?: Record<string, string>
  ): boolean {
    const existing = this.getProfile(profileId)
    if (!existing) return false

    const platformsSet = new Set(existing.detectedPlatforms || [])
    const prevSize = platformsSet.size
    platformsSet.add(platform)

    const nextAccounts = { ...(existing.detectedAccounts || {}) }
    let accountChanged = false
    if (accountLabel && accountLabel.trim() && nextAccounts[platform] !== accountLabel.trim()) {
      nextAccounts[platform] = accountLabel.trim()
      accountChanged = true
    }

    const nextExtra = { ...(existing.platformExtra || {}) }
    let extraChanged = false
    if (extraPatch) {
      for (const [k, v] of Object.entries(extraPatch)) {
        if (v && nextExtra[k] !== v) {
          nextExtra[k] = v
          extraChanged = true
        }
      }
    }

    if (platformsSet.size === prevSize && !accountChanged && !extraChanged && existing.authStatus === 'logged_in') {
      return false
    }

    const summaryNotes = Object.entries(nextAccounts)
      .map(([p, acc]) => `${p === 'youtube' ? 'YT' : p === 'tiktok' ? 'TK' : 'FB'}:${acc}`)
      .join(' | ')

    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE profiles SET
          detected_platforms_json = ?,
          detected_accounts_json = ?,
          platform_extra_json = ?,
          account_username = COALESCE(?, account_username),
          auth_status = 'logged_in',
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        JSON.stringify(Array.from(platformsSet)),
        JSON.stringify(nextAccounts),
        JSON.stringify(nextExtra),
        summaryNotes || null,
        now,
        profileId
      )
    return true
  }

  deleteProfile(id: string): void {
    this.db.prepare('DELETE FROM tasks WHERE profile_id = ?').run(id)
    this.db.prepare('DELETE FROM profiles WHERE id = ?').run(id)
  }

  private mapProfileRow(r: Record<string, unknown>): BrowserProfile {
    let customProxy: BrowserProfile['customProxy']
    if (r.custom_proxy_json) {
      try {
        customProxy = JSON.parse(String(r.custom_proxy_json))
      } catch {
        customProxy = undefined
      }
    }
    let fingerprint: FingerprintConfig
    try {
      fingerprint = JSON.parse(String(r.fingerprint_json))
    } catch {
      fingerprint = buildDefaultFingerprint(String(r.platform || 'youtube'))
    }
    let platformExtra: Record<string, string> = {}
    if (r.platform_extra_json) {
      try {
        platformExtra = JSON.parse(String(r.platform_extra_json))
      } catch {
        platformExtra = {}
      }
    }
    let detectedPlatforms: string[] = []
    if (r.detected_platforms_json) {
      try {
        const arr = JSON.parse(String(r.detected_platforms_json))
        if (Array.isArray(arr)) detectedPlatforms = arr.map(String)
      } catch {
        detectedPlatforms = []
      }
    }
    let detectedAccounts: Record<string, string> = {}
    if (r.detected_accounts_json) {
      try {
        detectedAccounts = JSON.parse(String(r.detected_accounts_json)) || {}
      } catch {
        detectedAccounts = {}
      }
    }
    return {
      id: String(r.id),
      serialNumber: Number(r.serial_number),
      name: String(r.name),
      groupName: String(r.group_name),
      platform: String(r.platform),
      accountUsername: r.account_username ? String(r.account_username) : undefined,
      notes: r.notes ? String(r.notes) : undefined,
      proxyMode: (r.proxy_mode as BrowserProfile['proxyMode']) || 'none',
      proxyId: r.proxy_id ? String(r.proxy_id) : undefined,
      customProxy,
      fingerprint,
      platformExtra,
      detectedPlatforms,
      detectedAccounts,
      lastExitIp: r.last_exit_ip ? String(r.last_exit_ip) : undefined,
      lastCountry: r.last_country ? String(r.last_country) : undefined,
      lastOpenedAt: r.last_opened_at ? String(r.last_opened_at) : undefined,
      authStatus: (r.auth_status as BrowserProfile['authStatus']) || 'unknown',
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }

  // ==================== Publish Tasks ====================

  listTasks(): PublishTask[] {
    const rows = this.db
      .prepare(
        `SELECT t.*, p.name AS profile_name
         FROM tasks t
         LEFT JOIN profiles p ON p.id = t.profile_id
         ORDER BY t.created_at DESC`
      )
      .all() as Record<string, unknown>[]
    return rows.map((r) => this.mapTaskRow(r))
  }

  getTask(id: string): PublishTask | undefined {
    const row = this.db
      .prepare(
        `SELECT t.*, p.name AS profile_name
         FROM tasks t
         LEFT JOIN profiles p ON p.id = t.profile_id
         WHERE t.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined
    return row ? this.mapTaskRow(row) : undefined
  }

  createTask(input: {
    title: string
    description: string
    tags: string[]
    contentType: PublishTask['contentType']
    mediaPaths: string[]
    coverPath?: string
    platform: string
    profileId: string
    visibility: PublishTask['visibility']
    scheduledAt?: string
  }): PublishTask {
    const id = randomUUID()
    const now = new Date().toISOString()
    const isFutureSchedule =
      input.scheduledAt && new Date(input.scheduledAt).getTime() > Date.now() + 5000
    const initialStatus: TaskStatus = isFutureSchedule ? 'scheduled' : 'pending'
    const initialLog: TaskLogEntry[] = [
      {
        time: now,
        level: 'info',
        message: isFutureSchedule
          ? `任务已创建，计划于 ${new Date(input.scheduledAt!).toLocaleString('zh-CN')} 自动执行`
          : '任务已加入待执行发布队列'
      }
    ]

    this.db
      .prepare(
        `INSERT INTO tasks (
          id, title, description, tags_json, content_type, media_paths_json, cover_path,
          platform, profile_id, visibility, scheduled_at, status, logs_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.title,
        input.description,
        JSON.stringify(input.tags || []),
        input.contentType,
        JSON.stringify(input.mediaPaths || []),
        input.coverPath || null,
        input.platform,
        input.profileId,
        input.visibility || 'public',
        input.scheduledAt || null,
        initialStatus,
        JSON.stringify(initialLog),
        now,
        now
      )
    return this.getTask(id)!
  }

  updateTaskStatus(
    id: string,
    patch: {
      status?: TaskStatus
      waitingReason?: string | null
      publishedUrl?: string | null
      errorMessage?: string | null
      appendLog?: { level: TaskLogEntry['level']; message: string }
    }
  ): PublishTask | undefined {
    const existing = this.getTask(id)
    if (!existing) return undefined
    const logs = [...existing.logs]
    if (patch.appendLog) {
      logs.push({
        time: new Date().toISOString(),
        level: patch.appendLog.level,
        message: patch.appendLog.message
      })
    }
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE tasks SET
          status = ?,
          waiting_reason = ?,
          published_url = ?,
          error_message = ?,
          logs_json = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? existing.status,
        patch.waitingReason !== undefined ? patch.waitingReason : existing.waitingReason || null,
        patch.publishedUrl !== undefined ? patch.publishedUrl : existing.publishedUrl || null,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage || null,
        JSON.stringify(logs),
        now,
        id
      )
    return this.getTask(id)
  }

  deleteTask(id: string): void {
    this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
  }

  private mapTaskRow(r: Record<string, unknown>): PublishTask {
    const safeParse = <T>(raw: unknown, fallback: T): T => {
      if (!raw) return fallback
      try {
        return JSON.parse(String(raw)) as T
      } catch {
        return fallback
      }
    }
    return {
      id: String(r.id),
      title: String(r.title),
      description: String(r.description || ''),
      tags: safeParse<string[]>(r.tags_json, []),
      contentType: r.content_type as PublishTask['contentType'],
      mediaPaths: safeParse<string[]>(r.media_paths_json, []),
      coverPath: r.cover_path ? String(r.cover_path) : undefined,
      platform: String(r.platform),
      profileId: String(r.profile_id),
      profileName: r.profile_name ? String(r.profile_name) : undefined,
      visibility: (r.visibility as PublishTask['visibility']) || 'public',
      scheduledAt: r.scheduled_at ? String(r.scheduled_at) : undefined,
      status: (r.status as TaskStatus) || 'pending',
      waitingReason: r.waiting_reason ? String(r.waiting_reason) : undefined,
      publishedUrl: r.published_url ? String(r.published_url) : undefined,
      errorMessage: r.error_message ? String(r.error_message) : undefined,
      logs: safeParse<TaskLogEntry[]>(r.logs_json, []),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }
}
