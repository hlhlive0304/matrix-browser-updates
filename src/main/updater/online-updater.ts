import { app, shell } from 'electron'
import { createHash } from 'crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import http from 'http'
import https from 'https'
import { join } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import type { UpdateState } from '@shared/types'

const execFileAsync = promisify(execFile)

export interface RemoteUpdateManifest {
  version: string
  releaseDate?: string
  notes?: string
  bundleZipUrl?: string
  installerUrl?: string
  sha256?: string
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0
    const vb = pb[i] || 0
    if (va > vb) return 1
    if (va < vb) return -1
  }
  return 0
}

/**
 * Parse a GitHub repository input such as:
 * - "owner/repo"
 * - "https://github.com/owner/repo"
 * - "https://github.com/owner/repo.git"
 */
function parseGitHubRepoSlug(input: string): string | null {
  const trimmed = input.trim().replace(/\.git$/i, '').replace(/\/+$/, '')
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return trimmed
  }
  const match = trimmed.match(/^https?:\/\/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)$/i)
  return match ? match[1] : null
}

export class OnlineUpdater {
  private readonly appRoot: string
  private readonly otaMetaPath: string
  private readonly tempDir: string
  private cachedManifest: RemoteUpdateManifest | null = null
  private state: UpdateState
  private onStateChange?: (state: UpdateState) => void

  constructor(dataDir: string, onStateChange?: (state: UpdateState) => void) {
    this.appRoot = app.getAppPath()
    this.otaMetaPath = join(dataDir, 'ota-version.json')
    this.tempDir = join(dataDir, 'updates-temp')
    mkdirSync(this.tempDir, { recursive: true })
    this.onStateChange = onStateChange

    this.state = {
      currentVersion: this.readCurrentVersion(),
      checking: false,
      downloading: false,
      updateAvailable: false,
      percent: 0,
      statusText: '当前已是最新版本'
    }
  }

  private readCurrentVersion(): string {
    let pkgVer = app.getVersion() || '1.0.0'
    try {
      const pkgPath = join(this.appRoot, 'package.json')
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
        if (pkg.version) pkgVer = String(pkg.version)
      }
    } catch {
      // ignore
    }

    if (existsSync(this.otaMetaPath)) {
      try {
        const meta = JSON.parse(readFileSync(this.otaMetaPath, 'utf8'))
        if (meta.version && compareSemver(String(meta.version), pkgVer) > 0) {
          return String(meta.version)
        }
      } catch {
        // ignore
      }
    }
    return pkgVer
  }

  getState(): UpdateState {
    return {
      ...this.state,
      currentVersion: this.readCurrentVersion()
    }
  }

  private emit(patch: Partial<UpdateState>): UpdateState {
    this.state = {
      ...this.state,
      ...patch,
      currentVersion: this.readCurrentVersion()
    }
    this.onStateChange?.(this.getState())
    return this.getState()
  }

  private async resolveManifestFromSource(sourceInput: string): Promise<RemoteUpdateManifest> {
    const repoSlug = parseGitHubRepoSlug(sourceInput)
    if (repoSlug) {
      const apiUrl = `https://api.github.com/repos/${repoSlug}/releases/latest`
      const raw = await this.fetchText(apiUrl)
      const release = JSON.parse(raw) as Record<string, unknown>
      const tagName = String(release.tag_name || '').replace(/^v/i, '')
      if (!tagName) {
        throw new Error(`GitHub 仓库 ${repoSlug} 尚未发布任何 Release 版本`)
      }

      const assets = Array.isArray(release.assets)
        ? (release.assets as Array<Record<string, unknown>>)
        : []

      // Check if release includes latest.json with sha256 metadata
      const latestJsonAsset = assets.find(
        (a) => String(a.name || '').toLowerCase() === 'latest.json'
      )
      let sha256: string | undefined
      if (latestJsonAsset && latestJsonAsset.browser_download_url) {
        try {
          const metaRaw = await this.fetchText(String(latestJsonAsset.browser_download_url))
          const parsedMeta = JSON.parse(metaRaw) as RemoteUpdateManifest
          sha256 = parsedMeta.sha256
        } catch {
          // optional sha256
        }
      }

      const bundleAsset = assets.find((a) => {
        const name = String(a.name || '').toLowerCase()
        return name.startsWith('app-bundle') && name.endsWith('.zip')
      })
      const exeAsset = assets.find((a) => String(a.name || '').toLowerCase().endsWith('.exe'))

      return {
        version: tagName,
        releaseDate: release.published_at ? String(release.published_at) : undefined,
        notes: release.body ? String(release.body) : `GitHub Release v${tagName}`,
        bundleZipUrl: bundleAsset?.browser_download_url
          ? String(bundleAsset.browser_download_url)
          : undefined,
        installerUrl: exeAsset?.browser_download_url
          ? String(exeAsset.browser_download_url)
          : undefined,
        sha256
      }
    }

    // Direct manifest JSON URL
    const raw = await this.fetchText(sourceInput)
    const manifest = JSON.parse(raw) as RemoteUpdateManifest
    if (!manifest || !manifest.version) {
      throw new Error('远端更新清单格式无效（缺少 version 字段）')
    }
    return manifest
  }

  async checkForUpdates(sourceInput: string, silent = false): Promise<UpdateState> {
    const trimmed = sourceInput.trim()
    if (!trimmed) {
      if (!silent) {
        return this.emit({
          checking: false,
          error: '请先绑定 GitHub 仓库地址（如 username/matrix-browser）',
          statusText: '尚未绑定 GitHub 更新仓库'
        })
      }
      return this.getState()
    }

    this.emit({
      checking: true,
      error: undefined,
      statusText: '正在连接 GitHub Releases 检查最新版本...'
    })

    try {
      const manifest = await this.resolveManifestFromSource(trimmed)
      this.cachedManifest = manifest
      const current = this.readCurrentVersion()
      const hasNewer = compareSemver(manifest.version, current) > 0

      if (hasNewer) {
        return this.emit({
          checking: false,
          updateAvailable: true,
          latestVersion: manifest.version,
          releaseNotes: manifest.notes || '',
          statusText: `发现 GitHub 新版本 v${manifest.version}，可一键在线升级`
        })
      }

      return this.emit({
        checking: false,
        updateAvailable: false,
        latestVersion: manifest.version,
        releaseNotes: manifest.notes || '',
        statusText: `当前 v${current} 已是 GitHub 最新版本`
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return this.emit({
        checking: false,
        error: silent ? undefined : msg,
        statusText: silent ? '就绪' : `检查更新提示: ${msg}`
      })
    }
  }

  async applyUpdate(sourceInput: string): Promise<void> {
    if (this.state.downloading) return
    if (!this.cachedManifest) {
      await this.checkForUpdates(sourceInput, false)
    }
    const manifest = this.cachedManifest
    if (!manifest || !this.state.updateAvailable) {
      throw new Error('当前没有可安装的在线更新版本')
    }

    if (manifest.bundleZipUrl) {
      const zipPath = join(this.tempDir, `ota-${manifest.version}.zip`)
      try {
        this.emit({
          downloading: true,
          percent: 2,
          error: undefined,
          statusText: `正在从 GitHub 下载热更新包 v${manifest.version}...`
        })

        await this.downloadFile(manifest.bundleZipUrl, zipPath)

        if (manifest.sha256) {
          this.emit({ percent: 92, statusText: '正在校验 SHA-256 完整性...' })
          const digest = createHash('sha256').update(readFileSync(zipPath)).digest('hex')
          if (digest.toLowerCase() !== manifest.sha256.trim().toLowerCase()) {
            throw new Error('更新包 SHA-256 校验不一致，已取消覆盖')
          }
        }

        this.emit({ percent: 96, statusText: '正在写入更新并自动重启软件...' })
        await this.extractZip(zipPath, this.appRoot)

        writeFileSync(
          this.otaMetaPath,
          JSON.stringify(
            {
              version: manifest.version,
              updatedAt: new Date().toISOString()
            },
            null,
            2
          ),
          'utf8'
        )

        try {
          unlinkSync(zipPath)
        } catch {
          // ignore
        }

        this.emit({
          downloading: false,
          updateAvailable: false,
          percent: 100,
          statusText: `升级至 v${manifest.version} 完成，正在自动重启...`
        })

        setTimeout(() => {
          app.relaunch()
          app.exit(0)
        }, 900)
        return
      } catch (err) {
        try {
          if (existsSync(zipPath)) unlinkSync(zipPath)
        } catch {
          // ignore
        }
        const msg = err instanceof Error ? err.message : String(err)
        this.emit({
          downloading: false,
          percent: 0,
          error: msg,
          statusText: '在线更新失败'
        })
        throw err
      }
    }

    if (manifest.installerUrl) {
      const exePath = join(this.tempDir, `MatrixBrowser-Setup-${manifest.version}.exe`)
      try {
        this.emit({
          downloading: true,
          percent: 2,
          error: undefined,
          statusText: `正在从 GitHub 下载安装包 v${manifest.version}...`
        })
        await this.downloadFile(manifest.installerUrl, exePath)
        this.emit({
          downloading: false,
          percent: 100,
          statusText: '下载完成，正在启动安装向导...'
        })
        await shell.openPath(exePath)
        setTimeout(() => app.quit(), 800)
        return
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.emit({
          downloading: false,
          percent: 0,
          error: msg,
          statusText: '下载安装包失败'
        })
        throw err
      }
    }

    throw new Error('该 GitHub Release 未包含 app-bundle-*.zip 或 .exe 安装包附件')
  }

  private async extractZip(zipPath: string, destDir: string): Promise<void> {
    try {
      await execFileAsync('tar.exe', ['-xf', zipPath, '-C', destDir])
    } catch {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
      ])
    }
  }

  private fetchText(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const client = url.startsWith('https:') ? https : http
      const req = client.get(
        url,
        {
          headers: {
            'User-Agent': 'MatrixBrowser-Updater/1.0',
            Accept: 'application/vnd.github+json',
            'Cache-Control': 'no-cache'
          }
        },
        (res) => {
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            this.fetchText(res.headers.location).then(resolve).catch(reject)
            return
          }
          if (res.statusCode === 404) {
            reject(new Error('未找到对应的 GitHub 仓库或尚未发布首个 Release (404)'))
            return
          }
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode}`))
            return
          }
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        }
      )
      req.setTimeout(15000, () => req.destroy(new Error('连接 GitHub 超时')))
      req.on('error', reject)
    })
  }

  private downloadFile(url: string, destPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const doGet = (targetUrl: string): void => {
        const client = targetUrl.startsWith('https:') ? https : http
        const req = client.get(
          targetUrl,
          { headers: { 'User-Agent': 'MatrixBrowser-Updater/1.0' } },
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
              reject(new Error(`下载失败 (HTTP ${res.statusCode})`))
              return
            }
            const total = Number(res.headers['content-length'] || 0)
            let downloaded = 0
            let lastTick = 0
            const out = createWriteStream(destPath)

            res.on('data', (chunk: Buffer) => {
              downloaded += chunk.length
              const now = Date.now()
              if (now - lastTick > 250) {
                lastTick = now
                const pct = total > 0 ? Math.min(90, Math.round((downloaded / total) * 90)) : 50
                this.emit({
                  downloading: true,
                  percent: pct,
                  statusText: `正在下载更新包: ${(downloaded / 1048576).toFixed(2)} MB`
                })
              }
            })

            res.pipe(out)
            out.on('finish', () => out.close(() => resolve()))
            out.on('error', reject)
          }
        )
        req.on('error', reject)
      }
      doGet(url)
    })
  }
}
