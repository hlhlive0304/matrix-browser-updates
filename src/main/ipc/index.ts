import { ipcMain, dialog, shell, BrowserWindow } from 'electron'
import { rmSync } from 'fs'
import type {
  AppSettings,
  CreateProfileInput,
  CreatePublishTasksBatchInput,
  InlineProxy,
  ProxyConfig,
  UpdateProfileInput
} from '@shared/types'
import { generateRandomSeed, type LocalDatabase } from '../db'
import type { KernelManager } from '../browser/kernel-manager'
import { parseProxyString, type ProxyBridgeManager } from '../browser/proxy-bridge'
import type { BrowserLauncher } from '../browser/launcher'
import type { PlatformRegistry } from '../automation/adapters/base'
import type { TaskRunner } from '../automation/task-runner'
import type { OnlineUpdater } from '../updater/online-updater'
import type { DriveManager } from '../drive/drive-manager'

export interface RegisterIpcDeps {
  db: LocalDatabase
  kernelManager: KernelManager
  proxyBridge: ProxyBridgeManager
  launcher: BrowserLauncher
  registry: PlatformRegistry
  taskRunner: TaskRunner
  updater: OnlineUpdater
  drive: DriveManager
}

export function broadcastToRenderers(channel: string, payload?: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

export function registerIpcHandlers(deps: RegisterIpcDeps): void {
  const { db, kernelManager, proxyBridge, launcher, registry, taskRunner, updater, drive } = deps

  // ---- Platforms ----
  ipcMain.handle('platforms:list', () => registry.listDescriptors())

  // ---- Profiles ----
  ipcMain.handle('profiles:list', () => launcher.listProfilesWithRuntime())

  ipcMain.handle('profiles:create', (_e, input: CreateProfileInput) => {
    const created = db.createProfile(input)
    broadcastToRenderers('event:profilesChanged')
    return { ...created, runtimeStatus: launcher.getRuntimeStatus(created.id) }
  })

  ipcMain.handle('profiles:update', (_e, input: UpdateProfileInput) => {
    const updated = db.updateProfile(input)
    broadcastToRenderers('event:profilesChanged')
    return updated
      ? { ...updated, runtimeStatus: launcher.getRuntimeStatus(updated.id) }
      : undefined
  })

  ipcMain.handle('profiles:regenerateSeed', () => generateRandomSeed())

  ipcMain.handle('profiles:delete', async (_e, profileId: string, deleteFiles = true) => {
    await launcher.stopProfile(profileId)
    const dir = db.getProfileUserDataDir(profileId)
    db.deleteProfile(profileId)
    if (deleteFiles) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // ignore file lock race
      }
    }
    broadcastToRenderers('event:profilesChanged')
    return true
  })

  ipcMain.handle('profiles:launchManual', async (_e, profileId: string) => {
    await launcher.launchManual(profileId)
    return true
  })

  ipcMain.handle('profiles:stop', async (_e, profileId: string) => {
    await launcher.stopProfile(profileId)
    return true
  })

  ipcMain.handle('profiles:launchBatch', async (_e, profileIds: string[]) => {
    return launcher.launchBatchManual(profileIds)
  })

  ipcMain.handle('profiles:stopBatch', async (_e, profileIds?: string[]) => {
    return launcher.stopBatchProfiles(profileIds)
  })

  ipcMain.handle('profiles:tileWindows', async () => {
    return launcher.tileRunningWindows()
  })

  ipcMain.handle('profiles:openFolder', (_e, profileId: string) => {
    const dir = db.getProfileUserDataDir(profileId)
    return shell.openPath(dir)
  })

  ipcMain.handle('profiles:importCookies', async (_e, profileId: string, rawJson: string) => {
    const count = await launcher.importCookies(profileId, rawJson)
    broadcastToRenderers('event:profilesChanged')
    return count
  })

  ipcMain.handle('profiles:exportCookies', async (_e, profileId: string) => {
    return launcher.exportCookies(profileId)
  })

  // ---- Proxies ----
  ipcMain.handle('proxies:list', () => db.listProxies())

  ipcMain.handle(
    'proxies:create',
    (_e, input: Omit<ProxyConfig, 'id' | 'status' | 'createdAt'>) => {
      return db.createProxy(input)
    }
  )

  ipcMain.handle('proxies:batchImport', (_e, rawText: string, defaultProtocol?: InlineProxy['protocol']) => {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    const created: ProxyConfig[] = []
    for (const line of lines) {
      const parsed = parseProxyString(line)
      if (!parsed) continue
      if (defaultProtocol && !/^(socks5|https?):\/\//i.test(line)) {
        parsed.protocol = defaultProtocol
      }
      const item = db.createProxy({
        name: `${parsed.protocol.toUpperCase()} ${parsed.host}:${parsed.port}`,
        ...parsed
      })
      created.push(item)
    }
    return created
  })

  ipcMain.handle('proxies:checkSaved', async (_e, proxyId: string) => {
    const proxy = db.getProxy(proxyId)
    if (!proxy) throw new Error('代理不存在')
    const res = await proxyBridge.checkProxy({
      protocol: proxy.protocol,
      host: proxy.host,
      port: proxy.port,
      username: proxy.username,
      password: proxy.password
    })
    db.updateProxyCheck(proxyId, {
      status: res.ok ? 'ok' : 'failed',
      lastExitIp: res.exitIp,
      lastCountry: res.country,
      lastCountryCode: res.countryCode,
      lastTimezone: res.timezone,
      lastLang: res.lang,
      lastAcceptLang: res.acceptLang,
      lastLatencyMs: res.latencyMs,
      lastCheckedAt: new Date().toISOString()
    })
    return res
  })

  ipcMain.handle('proxies:checkInline', async (_e, upstream: InlineProxy) => {
    return proxyBridge.checkProxy(upstream)
  })

  ipcMain.handle('proxies:delete', (_e, proxyId: string) => {
    db.deleteProxy(proxyId)
    broadcastToRenderers('event:profilesChanged')
    return true
  })

  // ---- Publish Tasks ----
  ipcMain.handle('tasks:list', () => db.listTasks())

  ipcMain.handle('tasks:createBatch', (_e, input: CreatePublishTasksBatchInput) => {
    const created = input.targets.map((target) =>
      db.createTask({
        title: input.title,
        description: input.description,
        tags: input.tags,
        contentType: input.contentType,
        mediaPaths: input.mediaPaths,
        coverPath: input.coverPath,
        platform: target.platform,
        profileId: target.profileId,
        visibility: input.visibility,
        scheduledAt: input.scheduledAt
      })
    )
    broadcastToRenderers('event:tasksChanged')
    taskRunner.triggerImmediateTick()
    return created
  })

  ipcMain.handle('tasks:resume', (_e, taskId: string) => {
    return taskRunner.resumeWaitingTask(taskId)
  })

  ipcMain.handle('tasks:cancel', (_e, taskId: string) => {
    taskRunner.cancelTask(taskId)
    return true
  })

  ipcMain.handle('tasks:retry', (_e, taskId: string) => {
    taskRunner.retryTask(taskId)
    return true
  })

  ipcMain.handle('tasks:delete', (_e, taskId: string) => {
    taskRunner.cancelTask(taskId)
    db.deleteTask(taskId)
    broadcastToRenderers('event:tasksChanged')
    return true
  })

  // ---- Online Updater (GitHub Releases OTA) ----
  ipcMain.handle('updater:getState', () => updater.getState())

  ipcMain.handle('updater:check', async (_e, silent = false) => {
    const settings = db.getSettings()
    return updater.checkForUpdates(settings.updateManifestUrl, Boolean(silent))
  })

  ipcMain.handle('updater:apply', async () => {
    const settings = db.getSettings()
    await updater.applyUpdate(settings.updateManifestUrl)
    return true
  })

  // ---- Google Drive ----
  ipcMain.handle('drive:getStatus', () => drive.getStatus())
  ipcMain.handle('drive:saveClient', (_e, clientId: string, clientSecret: string) =>
    drive.saveClient(clientId, clientSecret)
  )
  ipcMain.handle('drive:connect', () => drive.connect())
  ipcMain.handle('drive:disconnect', () => drive.disconnect())
  ipcMain.handle('drive:setAutoClean', (_e, on: boolean) => drive.setAutoClean(Boolean(on)))
  ipcMain.handle('drive:clearCache', () => drive.clearCache())
  ipcMain.handle(
    'drive:list',
    (_e, opts: { folderId: string; kind: 'video' | 'images'; query?: string; pageToken?: string }) =>
      drive.list(opts)
  )
  ipcMain.handle(
    'drive:download',
    (_e, items: Array<{ id: string; name: string; size?: number }>) => drive.download(items)
  )

  // ---- Kernel & Settings ----
  ipcMain.handle('settings:get', () => db.getSettings())

  ipcMain.handle('settings:update', (_e, partial: Partial<AppSettings>) => {
    const next = db.updateSettings(partial)
    broadcastToRenderers('event:kernelChanged', kernelManager.getKernelInfo(next))
    return next
  })

  ipcMain.handle('kernel:info', () => {
    return kernelManager.getKernelInfo(db.getSettings())
  })

  ipcMain.handle('kernel:downloadFingerprintChromium', async () => {
    return kernelManager.downloadFingerprintChromium(db.getSettings())
  })

  ipcMain.handle('kernel:importZip', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择下载好的 fingerprint-chromium Windows .zip 压缩包',
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return kernelManager.importLocalZipArchive(res.filePaths[0], db.getSettings())
  })

  // ---- File Pickers & External Links ----
  ipcMain.handle(
    'dialog:pickFiles',
    async (
      _e,
      opts: {
        title?: string
        mediaKind: 'video' | 'images' | 'executable'
      }
    ) => {
      const filters =
        opts.mediaKind === 'video'
          ? [{ name: '视频文件', extensions: ['mp4', 'mov', 'webm', 'mkv', 'avi'] }]
          : opts.mediaKind === 'images'
            ? [{ name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
            : [{ name: '浏览器可执行文件', extensions: ['exe'] }]

      const res = await dialog.showOpenDialog({
        title: opts.title || '选择文件',
        filters,
        properties: opts.mediaKind === 'images' ? ['openFile', 'multiSelections'] : ['openFile']
      })
      return res.canceled ? [] : res.filePaths
    }
  )

  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      return shell.openExternal(url)
    }
    return undefined
  })

  ipcMain.handle('shell:openDataDir', () => {
    return shell.openPath(db.dataDir)
  })
}
