import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  BrowserProfile,
  CreateProfileInput,
  CreatePublishTasksBatchInput,
  DriveDownloadProgress,
  DriveListResult,
  DriveStatus,
  InlineProxy,
  KernelInfo,
  PlatformDescriptor,
  ProxyCheckResult,
  ProxyConfig,
  PublishTask,
  UpdateProfileInput,
  UpdateState
} from '@shared/types'

export const matrixApi = {
  // Platforms
  listPlatforms: (): Promise<PlatformDescriptor[]> => ipcRenderer.invoke('platforms:list'),

  // Profiles
  listProfiles: (): Promise<BrowserProfile[]> => ipcRenderer.invoke('profiles:list'),
  createProfile: (input: CreateProfileInput): Promise<BrowserProfile> =>
    ipcRenderer.invoke('profiles:create', input),
  updateProfile: (input: UpdateProfileInput): Promise<BrowserProfile | undefined> =>
    ipcRenderer.invoke('profiles:update', input),
  regenerateSeed: (): Promise<number> => ipcRenderer.invoke('profiles:regenerateSeed'),
  deleteProfile: (profileId: string, deleteFiles = true): Promise<boolean> =>
    ipcRenderer.invoke('profiles:delete', profileId, deleteFiles),
  launchManual: (profileId: string): Promise<boolean> =>
    ipcRenderer.invoke('profiles:launchManual', profileId),
  stopProfile: (profileId: string): Promise<boolean> =>
    ipcRenderer.invoke('profiles:stop', profileId),
  launchBatchManual: (
    profileIds: string[]
  ): Promise<{
    launched: number
    skipped: number
    errors: Array<{ id: string; name: string; error: string }>
  }> => ipcRenderer.invoke('profiles:launchBatch', profileIds),
  stopBatchProfiles: (profileIds?: string[]): Promise<number> =>
    ipcRenderer.invoke('profiles:stopBatch', profileIds),
  tileWindows: (): Promise<number> => ipcRenderer.invoke('profiles:tileWindows'),
  openProfileFolder: (profileId: string): Promise<string> =>
    ipcRenderer.invoke('profiles:openFolder', profileId),
  importCookies: (profileId: string, rawJson: string): Promise<number> =>
    ipcRenderer.invoke('profiles:importCookies', profileId, rawJson),
  exportCookies: (profileId: string): Promise<string> =>
    ipcRenderer.invoke('profiles:exportCookies', profileId),

  // Proxies
  listProxies: (): Promise<ProxyConfig[]> => ipcRenderer.invoke('proxies:list'),
  createProxy: (
    input: Omit<ProxyConfig, 'id' | 'status' | 'createdAt'>
  ): Promise<ProxyConfig> => ipcRenderer.invoke('proxies:create', input),
  batchImportProxies: (
    rawText: string,
    defaultProtocol?: InlineProxy['protocol']
  ): Promise<ProxyConfig[]> => ipcRenderer.invoke('proxies:batchImport', rawText, defaultProtocol),
  checkSavedProxy: (proxyId: string): Promise<ProxyCheckResult> =>
    ipcRenderer.invoke('proxies:checkSaved', proxyId),
  checkInlineProxy: (upstream: InlineProxy): Promise<ProxyCheckResult> =>
    ipcRenderer.invoke('proxies:checkInline', upstream),
  deleteProxy: (proxyId: string): Promise<boolean> =>
    ipcRenderer.invoke('proxies:delete', proxyId),

  // Publish Tasks
  listTasks: (): Promise<PublishTask[]> => ipcRenderer.invoke('tasks:list'),
  createTasksBatch: (input: CreatePublishTasksBatchInput): Promise<PublishTask[]> =>
    ipcRenderer.invoke('tasks:createBatch', input),
  resumeTask: (taskId: string): Promise<boolean> => ipcRenderer.invoke('tasks:resume', taskId),
  cancelTask: (taskId: string): Promise<boolean> => ipcRenderer.invoke('tasks:cancel', taskId),
  retryTask: (taskId: string): Promise<boolean> => ipcRenderer.invoke('tasks:retry', taskId),
  deleteTask: (taskId: string): Promise<boolean> => ipcRenderer.invoke('tasks:delete', taskId),

  // Online Updater (GitHub Releases OTA)
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke('updater:getState'),
  checkForUpdates: (silent = false): Promise<UpdateState> =>
    ipcRenderer.invoke('updater:check', silent),
  applyUpdate: (): Promise<boolean> => ipcRenderer.invoke('updater:apply'),

  // Kernel & Settings
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  updateSettings: (partial: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:update', partial),
  getKernelInfo: (): Promise<KernelInfo> => ipcRenderer.invoke('kernel:info'),
  downloadFingerprintChromium: (): Promise<KernelInfo> =>
    ipcRenderer.invoke('kernel:downloadFingerprintChromium'),
  importKernelZip: (): Promise<KernelInfo | null> => ipcRenderer.invoke('kernel:importZip'),

  // Google Drive
  driveGetStatus: (): Promise<DriveStatus> => ipcRenderer.invoke('drive:getStatus'),
  driveSaveClient: (clientId: string, clientSecret: string): Promise<DriveStatus> =>
    ipcRenderer.invoke('drive:saveClient', clientId, clientSecret),
  driveConnect: (): Promise<DriveStatus> => ipcRenderer.invoke('drive:connect'),
  driveDisconnect: (): Promise<DriveStatus> => ipcRenderer.invoke('drive:disconnect'),
  driveSetAutoClean: (on: boolean): Promise<DriveStatus> =>
    ipcRenderer.invoke('drive:setAutoClean', on),
  driveClearCache: (): Promise<number> => ipcRenderer.invoke('drive:clearCache'),
  driveList: (opts: {
    folderId: string
    kind: 'video' | 'images'
    query?: string
    pageToken?: string
  }): Promise<DriveListResult> => ipcRenderer.invoke('drive:list', opts),
  driveDownload: (items: Array<{ id: string; name: string; size?: number }>): Promise<string[]> =>
    ipcRenderer.invoke('drive:download', items),
  onDriveProgress: (cb: (p: DriveDownloadProgress) => void): (() => void) => {
    const handler = (_e: unknown, p: DriveDownloadProgress): void => cb(p)
    ipcRenderer.on('event:driveProgress', handler)
    return () => ipcRenderer.removeListener('event:driveProgress', handler)
  },

  // Dialogs & Shell
  pickFiles: (opts: {
    title?: string
    mediaKind: 'video' | 'images' | 'executable'
  }): Promise<string[]> => ipcRenderer.invoke('dialog:pickFiles', opts),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url),
  openDataDir: (): Promise<string> => ipcRenderer.invoke('shell:openDataDir'),

  // Real-time event subscriptions
  onProfilesChanged: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('event:profilesChanged', handler)
    return () => ipcRenderer.removeListener('event:profilesChanged', handler)
  },
  onTasksChanged: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('event:tasksChanged', handler)
    return () => ipcRenderer.removeListener('event:tasksChanged', handler)
  },
  onKernelChanged: (cb: (info: KernelInfo) => void): (() => void) => {
    const handler = (_e: unknown, info: KernelInfo): void => cb(info)
    ipcRenderer.on('event:kernelChanged', handler)
    return () => ipcRenderer.removeListener('event:kernelChanged', handler)
  },
  onUpdaterChanged: (cb: (state: UpdateState) => void): (() => void) => {
    const handler = (_e: unknown, state: UpdateState): void => cb(state)
    ipcRenderer.on('event:updaterChanged', handler)
    return () => ipcRenderer.removeListener('event:updaterChanged', handler)
  }
}

contextBridge.exposeInMainWorld('matrixApi', matrixApi)
