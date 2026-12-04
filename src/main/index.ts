import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { LocalDatabase } from './db'
import { KernelManager } from './browser/kernel-manager'
import { ProxyBridgeManager } from './browser/proxy-bridge'
import { BrowserLauncher } from './browser/launcher'
import { createPlatformRegistry } from './automation/adapters'
import { TaskRunner } from './automation/task-runner'
import { OnlineUpdater } from './updater/online-updater'
import { DramaPipelineEngine } from './drama/pipeline-engine'
import { broadcastToRenderers, registerIpcHandlers } from './ipc'

let mainWindow: BrowserWindow | null = null
let launcherRef: BrowserLauncher | null = null
let taskRunnerRef: TaskRunner | null = null

function resolveAppDataDirectory(): string {
  // Store portable data folder right inside project root in dev, or beside userData in packaged mode
  if (!app.isPackaged) {
    return join(app.getAppPath(), 'data')
  }
  return join(app.getPath('userData'), 'matrix-data')
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1120,
    minHeight: 720,
    title: 'MatrixBrowser Studio — 防关联环境浏览器 & 多平台矩阵发布中心',
    icon: join(app.getAppPath(), 'resources', 'icon.ico'),
    autoHideMenuBar: true,
    backgroundColor: '#09090b',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      webviewTag: true
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler((details) => {
      if (details.url.includes('yd126.com')) {
        void contents.loadURL(details.url)
        return { action: 'deny' }
      }
      void shell.openExternal(details.url)
      return { action: 'deny' }
    })
  }
})

app.whenReady().then(() => {
  const dataDir = resolveAppDataDirectory()
  const db = new LocalDatabase(dataDir)

  const kernelManager = new KernelManager(dataDir, (info) => {
    broadcastToRenderers('event:kernelChanged', info)
  })
  const proxyBridge = new ProxyBridgeManager()
  const launcher = new BrowserLauncher(db, kernelManager, proxyBridge, () => {
    broadcastToRenderers('event:profilesChanged')
  })
  const registry = createPlatformRegistry()
  const taskRunner = new TaskRunner(db, launcher, registry, () => {
    broadcastToRenderers('event:tasksChanged')
  })
  const updater = new OnlineUpdater(dataDir, (uState) => {
    broadcastToRenderers('event:updaterChanged', uState)
  })
  const dramaEngine = new DramaPipelineEngine(
    db,
    taskRunner,
    (prog) => {
      broadcastToRenderers('event:dramaProgress', prog)
    },
    () => {
      broadcastToRenderers('event:tasksChanged')
    }
  )

  launcherRef = launcher
  taskRunnerRef = taskRunner

  registerIpcHandlers({
    db,
    kernelManager,
    proxyBridge,
    launcher,
    registry,
    taskRunner,
    updater,
    dramaEngine
  })

  taskRunner.start()
  createWindow()

  // Auto-check GitHub Releases update on startup if configured
  const initSettings = db.getSettings()
  if (initSettings.autoCheckUpdate && initSettings.updateManifestUrl.trim()) {
    setTimeout(() => {
      void updater.checkForUpdates(initSettings.updateManifestUrl, true)
    }, 2500)
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  taskRunnerRef?.stop()
  if (launcherRef) {
    void launcherRef.stopAll()
  }
})
