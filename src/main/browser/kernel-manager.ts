import { existsSync, mkdirSync, readdirSync, statSync, createWriteStream, unlinkSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import https from 'https'
import { execFile } from 'child_process'
import { promisify } from 'util'
import type { AppSettings, KernelDownloadState, KernelInfo } from '@shared/types'

const execFileAsync = promisify(execFile)

const SYSTEM_CHROME_CANDIDATES = [
  process.env['PROGRAMFILES'] ? join(process.env['PROGRAMFILES'], 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
  process.env['PROGRAMFILES(X86)'] ? join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
  process.env['LOCALAPPDATA'] ? join(process.env['LOCALAPPDATA'], 'Google', 'Chrome', 'Application', 'chrome.exe') : ''
].filter(Boolean)

function findChromeExecutableRecursively(rootDir: string, maxDepth = 4): string | undefined {
  if (!existsSync(rootDir) || maxDepth < 0) return undefined
  const direct = join(rootDir, 'chrome.exe')
  if (existsSync(direct)) return direct

  try {
    const entries = readdirSync(rootDir)
    for (const entry of entries) {
      const full = join(rootDir, entry)
      try {
        if (statSync(full).isDirectory()) {
          const found = findChromeExecutableRecursively(full, maxDepth - 1)
          if (found) return found
        }
      } catch {
        // ignore inaccessible entry
      }
    }
  } catch {
    // ignore
  }
  return undefined
}

export class KernelManager {
  private readonly kernelsDir: string
  private readonly fpKernelDir: string
  private downloadState: KernelDownloadState = {
    downloading: false,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    statusText: '未开始'
  }
  private onStateChange?: (info: KernelInfo) => void

  constructor(dataDir: string, onStateChange?: (info: KernelInfo) => void) {
    this.kernelsDir = join(dataDir, 'kernels')
    this.fpKernelDir = join(this.kernelsDir, 'fingerprint-chromium')
    mkdirSync(this.fpKernelDir, { recursive: true })
    this.onStateChange = onStateChange
  }

  getKernelInfo(settings: AppSettings): KernelInfo {
    const fpExe = findChromeExecutableRecursively(this.fpKernelDir)
    let fpVersion: string | undefined
    const verFile = join(this.fpKernelDir, 'version.txt')
    if (existsSync(verFile)) {
      try {
        fpVersion = readFileSync(verFile, 'utf8').trim()
      } catch {
        fpVersion = undefined
      }
    }

    const customExe =
      settings.customKernelPath && existsSync(settings.customKernelPath)
        ? settings.customKernelPath
        : undefined

    const sysChrome = SYSTEM_CHROME_CANDIDATES.find((p) => existsSync(p))

    let activeEngine: KernelInfo['activeEngine'] = 'none'
    let activeExecutablePath: string | undefined

    if (settings.preferredKernel === 'fingerprint-chromium' && fpExe) {
      activeEngine = 'fingerprint-chromium'
      activeExecutablePath = fpExe
    } else if (settings.preferredKernel === 'custom' && customExe) {
      activeEngine = 'custom-binary'
      activeExecutablePath = customExe
    } else if (settings.preferredKernel === 'system-chrome' && sysChrome) {
      activeEngine = 'system-chrome'
      activeExecutablePath = sysChrome
    } else {
      // 'auto' priority: fingerprint-chromium -> custom -> system-chrome
      if (fpExe) {
        activeEngine = 'fingerprint-chromium'
        activeExecutablePath = fpExe
      } else if (customExe) {
        activeEngine = 'custom-binary'
        activeExecutablePath = customExe
      } else if (sysChrome) {
        activeEngine = 'system-chrome'
        activeExecutablePath = sysChrome
      }
    }

    return {
      activeEngine,
      activeExecutablePath,
      fingerprintChromiumInstalled: Boolean(fpExe),
      fingerprintChromiumPath: fpExe,
      fingerprintChromiumVersion: fpVersion,
      customBinaryPath: customExe,
      systemChromePath: sysChrome,
      downloadState: { ...this.downloadState }
    }
  }

  /**
   * Import a locally downloaded fingerprint-chromium .zip archive and extract it into kernels/fingerprint-chromium
   */
  async importLocalZipArchive(zipPath: string, settings: AppSettings): Promise<KernelInfo> {
    if (!existsSync(zipPath)) {
      throw new Error('所选压缩包文件不存在')
    }
    this.updateDownloadState(
      {
        downloading: true,
        percent: 50,
        downloadedBytes: 0,
        totalBytes: 0,
        statusText: '正在解压本地反指纹内核压缩包...',
        error: undefined
      },
      settings
    )

    try {
      await this.extractArchive(zipPath, this.fpKernelDir)
      const exe = findChromeExecutableRecursively(this.fpKernelDir)
      if (!exe) {
        throw new Error('解压完成但未在压缩包内找到 chrome.exe，请确认压缩包是否为 Windows 版 Chromium 内核')
      }
      writeFileSync(join(this.fpKernelDir, 'version.txt'), 'local-import', 'utf8')
      this.updateDownloadState(
        {
          downloading: false,
          percent: 100,
          downloadedBytes: 0,
          totalBytes: 0,
          statusText: '本地反指纹内核导入成功'
        },
        settings
      )
      return this.getKernelInfo(settings)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.updateDownloadState(
        {
          downloading: false,
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          statusText: '导入失败',
          error: msg
        },
        settings
      )
      throw err
    }
  }

  /**
   * Automatically query latest release of `adryfish/fingerprint-chromium` on GitHub and download Windows x64 archive.
   */
  async downloadFingerprintChromium(settings: AppSettings): Promise<KernelInfo> {
    if (this.downloadState.downloading) {
      throw new Error('内核正在下载中，请勿重复点击')
    }

    this.updateDownloadState(
      {
        downloading: true,
        percent: 2,
        downloadedBytes: 0,
        totalBytes: 0,
        statusText: '正在查询 GitHub 最新版 fingerprint-chromium Windows 内核...',
        error: undefined
      },
      settings
    )

    const archiveTempPath = join(this.kernelsDir, 'fp-chromium-temp.zip')

    try {
      const release = await this.fetchJson(
        'https://api.github.com/repos/adryfish/fingerprint-chromium/releases/latest'
      )
      const tagName = String(release.tag_name || 'latest')
      const assets = Array.isArray(release.assets) ? (release.assets as Record<string, unknown>[]) : []

      // Look for Windows x64 zip archive first
      const zipAsset = assets.find((a) => {
        const name = String(a.name || '').toLowerCase()
        return name.endsWith('.zip') && (name.includes('win') || name.includes('x64'))
      })

      if (!zipAsset || !zipAsset.browser_download_url) {
        throw new Error(
          '当前 GitHub Release 未包含可直接免安装解压的 .zip 包（部分版本仅提供 .7z 或安装器），请前往 GitHub 下载解压后点击「选择本地内核 chrome.exe」直接挂载'
        )
      }

      const downloadUrl = String(zipAsset.browser_download_url)
      await this.downloadFileWithProgress(downloadUrl, archiveTempPath, settings)

      this.updateDownloadState(
        {
          ...this.downloadState,
          downloading: true,
          percent: 96,
          statusText: '下载完成，正在使用系统 tar 高速解压内核...'
        },
        settings
      )

      await this.extractArchive(archiveTempPath, this.fpKernelDir)
      try {
        unlinkSync(archiveTempPath)
      } catch {
        // ignore
      }

      const exe = findChromeExecutableRecursively(this.fpKernelDir)
      if (!exe) {
        throw new Error('解压后未找到 chrome.exe')
      }
      writeFileSync(join(this.fpKernelDir, 'version.txt'), tagName, 'utf8')

      this.updateDownloadState(
        {
          downloading: false,
          percent: 100,
          downloadedBytes: this.downloadState.totalBytes,
          totalBytes: this.downloadState.totalBytes,
          statusText: `fingerprint-chromium (${tagName}) 安装就绪`
        },
        settings
      )

      return this.getKernelInfo(settings)
    } catch (err) {
      try {
        if (existsSync(archiveTempPath)) unlinkSync(archiveTempPath)
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : String(err)
      this.updateDownloadState(
        {
          downloading: false,
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          statusText: '下载失败',
          error: msg
        },
        settings
      )
      throw err
    }
  }

  private async extractArchive(zipPath: string, destDir: string): Promise<void> {
    mkdirSync(destDir, { recursive: true })
    try {
      // Windows 10/11 built-in bsdtar is dramatically faster than PowerShell Expand-Archive
      await execFileAsync('tar.exe', ['-xf', zipPath, '-C', destDir])
    } catch {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
      ])
    }
  }

  private updateDownloadState(next: KernelDownloadState, settings: AppSettings): void {
    this.downloadState = next
    this.onStateChange?.(this.getKernelInfo(settings))
  }

  private fetchJson(url: string): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const req = https.get(
        url,
        {
          headers: {
            'User-Agent': 'MatrixBrowser-KernelManager/1.0',
            Accept: 'application/vnd.github+json'
          }
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            this.fetchJson(res.headers.location).then(resolve).catch(reject)
            return
          }
          if (res.statusCode !== 200) {
            reject(new Error(`GitHub API 请求失败 (HTTP ${res.statusCode})`))
            return
          }
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
            } catch (e) {
              reject(e)
            }
          })
        }
      )
      req.setTimeout(15000, () => req.destroy(new Error('连接 GitHub 超时')))
      req.on('error', reject)
    })
  }

  private downloadFileWithProgress(
    url: string,
    destPath: string,
    settings: AppSettings
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const doGet = (currentUrl: string): void => {
        const req = https.get(
          currentUrl,
          { headers: { 'User-Agent': 'MatrixBrowser-KernelManager/1.0' } },
          (res) => {
            if (
              res.statusCode &&
              res.statusCode >= 300 &&
              res.statusCode < 400 &&
              res.headers.location
            ) {
              doGet(res.headers.location)
              return
            }
            if (res.statusCode !== 200) {
              reject(new Error(`下载返回 HTTP ${res.statusCode}`))
              return
            }
            const total = Number(res.headers['content-length'] || 0)
            let downloaded = 0
            let lastEmit = 0
            const file = createWriteStream(destPath)

            res.on('data', (chunk: Buffer) => {
              downloaded += chunk.length
              const now = Date.now()
              if (now - lastEmit > 300) {
                lastEmit = now
                const pct = total > 0 ? Math.min(95, Math.round((downloaded / total) * 95)) : 50
                const mb = (downloaded / 1048576).toFixed(1)
                const totalMb = total > 0 ? (total / 1048576).toFixed(1) : '?'
                this.updateDownloadState(
                  {
                    downloading: true,
                    percent: pct,
                    downloadedBytes: downloaded,
                    totalBytes: total,
                    statusText: `正在下载反指纹内核: ${mb} MB / ${totalMb} MB`
                  },
                  settings
                )
              }
            })

            res.pipe(file)
            file.on('finish', () => {
              file.close(() => resolve())
            })
            file.on('error', reject)
          }
        )
        req.on('error', reject)
      }
      doGet(url)
    })
  }
}
