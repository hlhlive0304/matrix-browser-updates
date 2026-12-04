import { spawn, type ChildProcess } from 'child_process'
import type { BrowserContext } from 'patchright'
import type {
  BrowserProfile,
  CookieItem,
  InlineProxy,
  ProxyCheckResult,
  RuntimeProfileStatus
} from '@shared/types'
import type { LocalDatabase } from '../db'
import type { KernelManager } from './kernel-manager'
import type { ProxyBridgeManager } from './proxy-bridge'
import { join } from 'path'
import { buildBrowserLaunchArgs } from './fingerprint'
import { tileProfileBrowserWindows } from './window-tiler'
import { applyCustomIconToProfileWindow, ensureProfileBadgeIcon } from './profile-icon'
import { customizeProfileBeforeLaunch } from './profile-customizer'
import { clearStaleDevToolsPortFile, startTranslatorWatcher } from './page-translator'
import { writeStartPage } from './start-page'
import { existsSync, readdirSync } from 'fs'

interface ActiveManualSession {
  mode: 'running_manual'
  proc: ChildProcess
}

interface ActiveAutomationSession {
  mode: 'running_automation'
  context: BrowserContext
}

type ActiveSession = ActiveManualSession | ActiveAutomationSession

export class BrowserLauncher {
  private sessions = new Map<string, ActiveSession>()
  private onStatusChange?: () => void

  constructor(
    private readonly db: LocalDatabase,
    private readonly kernelManager: KernelManager,
    private readonly proxyBridge: ProxyBridgeManager,
    onStatusChange?: () => void
  ) {
    this.onStatusChange = onStatusChange
  }

  getRuntimeStatus(profileId: string): RuntimeProfileStatus {
    const s = this.sessions.get(profileId)
    return s ? s.mode : 'stopped'
  }

  listProfilesWithRuntime(): BrowserProfile[] {
    return this.db.listProfiles().map((p) => ({
      ...p,
      runtimeStatus: this.getRuntimeStatus(p.id)
    }))
  }

  resolveUpstreamProxy(profile: BrowserProfile): InlineProxy | undefined {
    if (profile.proxyMode === 'saved' && profile.proxyId) {
      const saved = this.db.getProxy(profile.proxyId)
      if (!saved) {
        throw new Error(`环境「${profile.name}」关联的代理已被删除，请重新配置代理`)
      }
      return {
        protocol: saved.protocol,
        host: saved.host,
        port: saved.port,
        username: saved.username,
        password: saved.password
      }
    }
    if (profile.proxyMode === 'custom' && profile.customProxy) {
      return profile.customProxy
    }
    return undefined
  }

  private async prepareEnvironment(profileId: string): Promise<{
    profile: BrowserProfile
    exePath: string
    isFingerprintChromium: boolean
    userDataDir: string
    localProxyPort?: number
    proxyProtocol?: string
    ipInfo?: ProxyCheckResult
  }> {
    const profile = this.db.getProfile(profileId)
    if (!profile) {
      throw new Error('找不到指定的浏览器环境')
    }

    const settings = this.db.getSettings()
    const kernel = this.kernelManager.getKernelInfo(settings)
    if (!kernel.activeExecutablePath || kernel.activeEngine === 'none') {
      throw new Error('未检测到可用的浏览器内核，请前往「内核与设置」页面下载反指纹内核或指定 Chrome 路径')
    }

    const upstream = this.resolveUpstreamProxy(profile)
    let localProxyPort: number | undefined
    let ipInfo: ProxyCheckResult | undefined

    if (upstream) {
      if (settings.defaultCheckIpBeforeLaunch || profile.fingerprint.autoMatchIpLocale) {
        const check = await this.proxyBridge.checkProxy(upstream)
        if (!check.ok) {
          throw new Error(
            `代理连通性保护拦截：无法连接代理 ${upstream.host}:${upstream.port}（${check.error || '连接失败'}），已阻止直连启动以防真实 IP 泄漏`
          )
        }
        ipInfo = check
        this.db.recordProfileLaunchMeta(profile.id, {
          exitIp: check.exitIp,
          country: check.country,
          timezone: check.timezone,
          lang: check.lang,
          acceptLang: check.acceptLang
        })
        if (profile.proxyMode === 'saved' && profile.proxyId) {
          this.db.updateProxyCheck(profile.proxyId, {
            status: 'ok',
            lastExitIp: check.exitIp,
            lastCountry: check.country,
            lastCountryCode: check.countryCode,
            lastTimezone: check.timezone,
            lastLang: check.lang,
            lastAcceptLang: check.acceptLang,
            lastLatencyMs: check.latencyMs,
            lastCheckedAt: new Date().toISOString()
          })
        }
      } else {
        this.db.recordProfileLaunchMeta(profile.id, {})
      }

      localProxyPort = await this.proxyBridge.ensureBridge(profile.id, upstream)
    } else {
      this.db.recordProfileLaunchMeta(profile.id, {})
    }

    const refreshedProfile = this.db.getProfile(profileId)!
    const userDataDir = this.db.getProfileUserDataDir(profileId)

    return {
      profile: refreshedProfile,
      exePath: kernel.activeExecutablePath,
      isFingerprintChromium: kernel.activeEngine === 'fingerprint-chromium',
      userDataDir,
      localProxyPort,
      proxyProtocol: upstream?.protocol,
      ipInfo
    }
  }

  /**
   * Mode A: Pure native process launch (ZERO WebDriver / ZERO CDP attachment).
   * Used for initial manual account login ("log in once, persist forever") and daily browsing.
   */
  async launchManual(profileId: string): Promise<void> {
    if (this.sessions.has(profileId)) {
      throw new Error('该环境窗口已在运行中，请勿重复打开')
    }

    const {
      profile,
      exePath,
      isFingerprintChromium,
      userDataDir,
      localProxyPort,
      proxyProtocol,
      ipInfo
    } = await this.prepareEnvironment(profileId)

    const iconPath = ensureProfileBadgeIcon(userDataDir, profile.serialNumber)
    customizeProfileBeforeLaunch(userDataDir, profile)
    clearStaleDevToolsPortFile(userDataDir)

    const args = buildBrowserLaunchArgs({
      fingerprint: profile.fingerprint,
      isFingerprintChromium,
      localProxyPort,
      userDataDir
    })

    const urls =
      profile.fingerprint.startupUrls && profile.fingerprint.startupUrls.length > 0
        ? profile.fingerprint.startupUrls
        : ['https://www.google.com']

    // Environment start page (IP / location / fingerprint info) is opened on EVERY launch
    const startPageUrl = writeStartPage({ userDataDir, profile, proxyProtocol, ipInfo })

    // Re-opening an already used environment restores the tabs from last time (--restore-last-session).
    // Only when there is no saved session yet do we fall back to the configured startup URLs.
    const hasSavedSession = this.hasSavedSession(userDataDir)
    const extraUrls = hasSavedSession ? [] : !profile.lastOpenedAt ? urls : [urls[0]]
    const restoreArgs = hasSavedSession ? ['--restore-last-session'] : []

    const proc = spawn(
      exePath,
      [...args, '--remote-debugging-port=0', ...restoreArgs, startPageUrl, ...extraUrls],
      {
        detached: false,
        stdio: 'ignore'
      }
    )

    const stopTranslator = startTranslatorWatcher(userDataDir, (detected) => {
      const changed = this.db.recordDetectedPlatformAuth(
        profileId,
        detected.platform,
        detected.accountLabel,
        detected.extraPatch
      )
      if (changed) {
        this.onStatusChange?.()
      }
    })

    // Asynchronously apply distinct Emerald-Teal numbered taskbar & window icon once window appears
    void applyCustomIconToProfileWindow({
      userDataDir,
      serialNumber: profile.serialNumber,
      profileName: profile.name,
      iconPath
    })

    this.sessions.set(profileId, { mode: 'running_manual', proc })
    this.onStatusChange?.()

    const cleanup = async (): Promise<void> => {
      stopTranslator()
      const cur = this.sessions.get(profileId)
      if (cur && cur.mode === 'running_manual' && cur.proc === proc) {
        this.sessions.delete(profileId)
      }
      await this.proxyBridge.stopBridge(profileId)
      this.onStatusChange?.()
    }

    proc.once('exit', () => {
      void cleanup()
    })
    proc.once('error', () => {
      void cleanup()
    })
  }

  private hasSavedSession(userDataDir: string): boolean {
    try {
      const dir = join(userDataDir, 'Default', 'Sessions')
      if (!existsSync(dir)) return false
      return readdirSync(dir).some((f) => /^(Session|Tabs)_/i.test(f))
    } catch {
      return false
    }
  }

  /**
   * Mode B: Stealth automation persistent context via Patchright (no Runtime.enable leak).
   * Reuses the exact same userDataDir, C++ fingerprint seed, and proxy tunnel as Mode A.
   */
  async acquireAutomationContext(profileId: string): Promise<{
    context: BrowserContext
    profile: BrowserProfile
    release: (keepOpen?: boolean) => Promise<void>
  }> {
    const active = this.sessions.get(profileId)
    if (active) {
      if (active.mode === 'running_manual') {
        throw new Error(
          '该环境当前处于手动打开状态，请先关闭该环境的手动浏览器窗口，以便自动化引擎安全接管其数据目录'
        )
      }
      throw new Error('该环境正在执行另一个自动化任务')
    }

    const { profile, exePath, isFingerprintChromium, userDataDir, localProxyPort } =
      await this.prepareEnvironment(profileId)

    const iconPath = ensureProfileBadgeIcon(userDataDir, profile.serialNumber)
    customizeProfileBeforeLaunch(userDataDir, profile)

    const args = buildBrowserLaunchArgs({
      fingerprint: profile.fingerprint,
      isFingerprintChromium,
      localProxyPort
      // userDataDir is passed directly as first arg to launchPersistentContext
    })

    const { chromium } = await import('patchright')

    const context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: exePath,
      headless: false, // Never use headless on YouTube / TikTok / Facebook
      viewport: null, // Natural OS window geometry
      locale: profile.fingerprint.language || 'en-US',
      timezoneId: profile.fingerprint.timezone || 'America/New_York',
      args,
      ignoreDefaultArgs: ['--enable-automation']
    })

    void applyCustomIconToProfileWindow({
      userDataDir,
      serialNumber: profile.serialNumber,
      profileName: profile.name,
      iconPath
    })

    this.sessions.set(profileId, { mode: 'running_automation', context })
    this.onStatusChange?.()

    let released = false
    const release = async (keepOpen = false): Promise<void> => {
      if (released) return
      released = true
      if (!keepOpen) {
        try {
          await context.close()
        } catch {
          // ignore close errors
        }
        this.sessions.delete(profileId)
        await this.proxyBridge.stopBridge(profileId)
        this.onStatusChange?.()
      } else {
        // Keep window open for user inspection until user closes all pages/browser
        context.once('close', () => {
          this.sessions.delete(profileId)
          void this.proxyBridge.stopBridge(profileId)
          this.onStatusChange?.()
        })
      }
    }

    context.once('close', () => {
      if (this.sessions.get(profileId)?.mode === 'running_automation') {
        this.sessions.delete(profileId)
        void this.proxyBridge.stopBridge(profileId)
        this.onStatusChange?.()
      }
    })

    return { context, profile, release }
  }

  async stopProfile(profileId: string): Promise<void> {
    const active = this.sessions.get(profileId)
    if (!active) return

    if (active.mode === 'running_manual') {
      await this.closeManualGracefully(active.proc)
    } else {
      try {
        await active.context.close()
      } catch {
        // ignore
      }
    }
    this.sessions.delete(profileId)
    await this.proxyBridge.stopBridge(profileId)
    this.onStatusChange?.()
  }

  /**
   * Ask Chrome to close its windows normally first (so the open tabs are flushed to the session file and can be
   * restored next time); only force-kill if it has not exited within a few seconds.
   */
  private async closeManualGracefully(proc: ChildProcess): Promise<void> {
    if (proc.exitCode !== null || proc.killed) return
    const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()))
    try {
      if (process.platform === 'win32' && proc.pid) {
        spawn('taskkill', ['/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true })
      } else {
        proc.kill('SIGTERM')
      }
    } catch {
      proc.kill()
    }
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>((r) => setTimeout(() => r(true), 5000))
    ])
    if (timedOut && proc.exitCode === null) {
      proc.kill()
    }
  }

  async stopAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys())
    await Promise.all(ids.map((id) => this.stopProfile(id)))
    await this.proxyBridge.stopAll()
  }

  async launchBatchManual(profileIds: string[]): Promise<{
    launched: number
    skipped: number
    errors: Array<{ id: string; name: string; error: string }>
  }> {
    let launched = 0
    let skipped = 0
    const errors: Array<{ id: string; name: string; error: string }> = []

    for (const id of profileIds) {
      if (this.sessions.has(id)) {
        skipped++
        continue
      }
      const prof = this.db.getProfile(id)
      try {
        await this.launchManual(id)
        launched++
        await new Promise((r) => setTimeout(r, 350))
      } catch (err) {
        errors.push({
          id,
          name: prof?.name || id.slice(0, 8),
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    return { launched, skipped, errors }
  }

  async stopBatchProfiles(profileIds?: string[]): Promise<number> {
    const targets =
      profileIds && profileIds.length > 0
        ? profileIds.filter((id) => this.sessions.has(id))
        : Array.from(this.sessions.keys())

    await Promise.all(targets.map((id) => this.stopProfile(id)))
    return targets.length
  }

  async tileRunningWindows(): Promise<number> {
    const profilesDir = join(this.db.dataDir, 'profiles')
    return tileProfileBrowserWindows(profilesDir)
  }

  /**
   * Import standard JSON cookies directly into a profile's persistent storage.
   */
  async importCookies(profileId: string, rawJson: string): Promise<number> {
    const parsed = JSON.parse(rawJson)
    if (!Array.isArray(parsed)) {
      throw new Error('Cookie 格式须为 JSON 数组（兼容 Cookie-Editor / EditThisCookie 导出格式）')
    }

    const normalized = parsed
      .filter((c: CookieItem) => c && c.name && c.domain)
      .map((c: CookieItem) => {
        const rawSameSite = String(c.sameSite || '').toLowerCase()
        let sameSite: 'Strict' | 'Lax' | 'None' | undefined
        if (rawSameSite === 'strict') sameSite = 'Strict'
        else if (rawSameSite === 'lax') sameSite = 'Lax'
        else if (rawSameSite === 'no_restriction' || rawSameSite === 'none') sameSite = 'None'

        const exp = c.expires ?? c.expirationDate
        return {
          name: String(c.name),
          value: String(c.value ?? ''),
          domain: String(c.domain),
          path: String(c.path || '/'),
          expires: typeof exp === 'number' && exp > 0 ? Math.floor(exp) : -1,
          httpOnly: Boolean(c.httpOnly),
          secure: sameSite === 'None' ? true : Boolean(c.secure),
          ...(sameSite ? { sameSite } : {})
        }
      })

    if (normalized.length === 0) {
      throw new Error('未找到有效的 Cookie 条目')
    }

    const { context, release } = await this.acquireAutomationContext(profileId)
    try {
      await context.addCookies(normalized)
      this.db.updateProfile({ id: profileId, authStatus: 'logged_in' })
      return normalized.length
    } finally {
      await release(false)
    }
  }

  async exportCookies(profileId: string): Promise<string> {
    const { context, release } = await this.acquireAutomationContext(profileId)
    try {
      const cookies = await context.cookies()
      return JSON.stringify(cookies, null, 2)
    } finally {
      await release(false)
    }
  }
}
