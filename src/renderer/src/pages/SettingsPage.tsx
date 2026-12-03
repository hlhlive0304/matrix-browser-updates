import React, { useEffect, useState } from 'react'
import {
  Download,
  FolderArchive,
  FolderOpen,
  ShieldCheck,
  ExternalLink,
  CheckCircle2,
  Cpu,
  RefreshCw,
  ArrowUpCircle,
  Cloud
} from 'lucide-react'
import type { AppSettings, KernelInfo, UpdateState } from '@shared/types'
import type { ToastMessage } from '../App'

interface SettingsPageProps {
  kernelInfo: KernelInfo | null
  settings: AppSettings | null
  updateState: UpdateState | null
  onRefresh: () => Promise<void>
  notify: (type: ToastMessage['type'], text: string) => void
}

export function SettingsPage({
  kernelInfo,
  settings,
  updateState,
  onRefresh,
  notify
}: SettingsPageProps): React.JSX.Element {
  const [repoInput, setRepoInput] = useState(settings?.updateManifestUrl || '')
  const [cloud, setCloud] = useState<{ configured: string; detected: string[]; effective: string } | null>(null)

  const refreshCloud = (): void => {
    void window.matrixApi.cloudGetInfo().then(setCloud)
  }

  useEffect(() => {
    refreshCloud()
  }, [])

  useEffect(() => {
    if (settings) {
      setRepoInput(settings.updateManifestUrl || '')
    }
  }, [settings])

  if (!settings || !kernelInfo) {
    return <div className="text-xs text-zinc-500">正在加载配置...</div>
  }

  const handleSaveRepoAndCheck = async (): Promise<void> => {
    await window.matrixApi.updateSettings({ updateManifestUrl: repoInput.trim() })
    await onRefresh()
    const st = await window.matrixApi.checkForUpdates(false)
    if (st.error) {
      notify('error', st.error)
    } else if (st.updateAvailable) {
      notify('success', `发现 GitHub 新版本 v${st.latestVersion}，可立即在线更新！`)
    } else {
      notify('info', st.statusText)
    }
  }

  const handleApplyUpdate = async (): Promise<void> => {
    try {
      await window.matrixApi.applyUpdate()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleDownloadKernel = async (): Promise<void> => {
    try {
      await window.matrixApi.downloadFingerprintChromium()
      notify('success', 'fingerprint-chromium C++ 反指纹内核已自动下载解压并激活！')
      await onRefresh()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleImportZip = async (): Promise<void> => {
    try {
      const res = await window.matrixApi.importKernelZip()
      if (res) {
        notify('success', '本地反指纹内核压缩包解压并激活成功！')
        await onRefresh()
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handlePickCustomExe = async (): Promise<void> => {
    const files = await window.matrixApi.pickFiles({
      title: '选择浏览器可执行文件 (chrome.exe)',
      mediaKind: 'executable'
    })
    if (files.length > 0) {
      await window.matrixApi.updateSettings({
        customKernelPath: files[0],
        preferredKernel: 'custom'
      })
      notify('success', '已挂载自定义内核路径')
      await onRefresh()
    }
  }

  const handleChooseCloudDir = async (): Promise<void> => {
    const dir = await window.matrixApi.cloudChooseDir()
    if (dir) {
      notify('success', `云盘目录已设置为：${dir}`)
      refreshCloud()
      await onRefresh()
    }
  }

  const handleResetCloudDir = async (): Promise<void> => {
    await window.matrixApi.updateSettings({ cloudDriveDir: '' })
    refreshCloud()
    await onRefresh()
  }

  const dl = kernelInfo.downloadState

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold text-zinc-100">内核、GitHub 在线更新与系统设置</h1>
        <p className="text-xs text-zinc-400 mt-1">
          管理 GitHub Releases 自动热更新、默认浏览器内核、自动化并发窗口数及代理防泄漏策略
        </p>
      </div>

      {/* GitHub Releases OTA Auto-Update Card */}
      <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-base font-semibold text-zinc-100">
            <ArrowUpCircle className="w-5 h-5 text-indigo-400" />
            GitHub 仓库在线更新 (OTA 热升级)
          </div>
          <span className="px-2.5 py-1 rounded-full bg-zinc-800 font-mono text-zinc-300">
            当前版本: v{updateState?.currentVersion || '1.0.0'}
          </span>
        </div>

        <p className="text-zinc-400 leading-relaxed">
          绑定你的 GitHub 仓库后，每次仓库发布新 Release（已内置 GitHub Actions 自动打包工作流），客户端启动时将自动检测并支持免重装一键热更新重启，所有本地账号与登录态完整保留。
        </p>

        <div className="flex gap-2.5">
          <input
            value={repoInput}
            onChange={(e) => setRepoInput(e.target.value)}
            placeholder="填入 GitHub 仓库，例如: yourname/matrix-browser 或 https://github.com/yourname/matrix-browser"
            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3.5 py-2 text-zinc-100 font-mono outline-none focus:border-indigo-500"
          />
          <button
            disabled={updateState?.checking || updateState?.downloading}
            onClick={() => void handleSaveRepoAndCheck()}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${updateState?.checking ? 'animate-spin' : ''}`} />
            {updateState?.checking ? '检测中...' : '保存并检查 GitHub 更新'}
          </button>
        </div>

        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.autoCheckUpdate}
            onChange={async (e) => {
              await window.matrixApi.updateSettings({ autoCheckUpdate: e.target.checked })
              await onRefresh()
            }}
            className="accent-indigo-500"
          />
          <span className="text-zinc-300">每次启动软件时自动连接 GitHub 检查新版本</span>
        </label>

        {updateState && (updateState.updateAvailable || updateState.downloading || updateState.error) && (
          <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-between gap-4">
            <div className="space-y-1">
              <div className={updateState.error ? 'text-rose-400' : 'text-indigo-300 font-medium'}>
                {updateState.error ? updateState.error : updateState.statusText}
              </div>
              {updateState.releaseNotes && !updateState.error && (
                <div className="text-[11px] text-zinc-400 whitespace-pre-line">
                  {updateState.releaseNotes}
                </div>
              )}
            </div>
            {updateState.updateAvailable && !updateState.downloading && (
              <button
                onClick={() => void handleApplyUpdate()}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shrink-0 cursor-pointer"
              >
                立即下载并重启升级
              </button>
            )}
          </div>
        )}
      </div>

      {/* Browser Kernel Card */}
      <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-base font-semibold text-zinc-100">
              <Cpu className="w-5 h-5 text-indigo-400" />
              浏览器启动内核管理 (当前默认：本机谷歌浏览器)
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              默认直接调用本机谷歌浏览器（Google Chrome）并打开 Google 首页；如果你后续需要更深度的 C++ 级硬件指纹种子隔离，也可随时下载切换至{' '}
              <code>fingerprint-chromium</code> 定制内核。
            </p>
          </div>
          {kernelInfo.activeEngine === 'system-chrome' ? (
            <span className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              默认谷歌浏览器已激活
            </span>
          ) : kernelInfo.fingerprintChromiumInstalled ? (
            <span className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              C++ 反指纹内核已激活
            </span>
          ) : null}
        </div>

        {(dl.downloading || dl.error) && (
          <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className={dl.error ? 'text-rose-400' : 'text-indigo-300'}>
                {dl.error ? `提示: ${dl.error}` : dl.statusText}
              </span>
              {dl.downloading && <span className="font-mono text-zinc-400">{dl.percent}%</span>}
            </div>
            {dl.downloading && (
              <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-indigo-500 transition-all duration-300"
                  style={{ width: `${dl.percent}%` }}
                />
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block text-zinc-400 mb-1.5">默认启动浏览器选择</label>
            <select
              value={settings.preferredKernel}
              onChange={async (e) => {
                await window.matrixApi.updateSettings({
                  preferredKernel: e.target.value as AppSettings['preferredKernel']
                })
                await onRefresh()
              }}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none"
            >
              <option value="system-chrome">默认本机谷歌浏览器 (Google Chrome)</option>
              <option value="auto">自动优选 (若装有反指纹内核则优先使用)</option>
              <option value="fingerprint-chromium">强制使用 fingerprint-chromium 反指纹内核</option>
              <option value="custom">使用手动指定的 chrome.exe 路径</option>
            </select>
          </div>
          <div>
            <label className="block text-zinc-400 mb-1.5">当前实际生效的浏览器路径</label>
            <div className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 font-mono text-[11px] text-emerald-300 truncate">
              {kernelInfo.activeExecutablePath || '未找到可执行文件'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-zinc-800/70">
          <button
            disabled={dl.downloading}
            onClick={() => void handleDownloadKernel()}
            className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4 text-indigo-400" />
            可选：在线下载安装 fingerprint-chromium 内核
          </button>

          <button
            disabled={dl.downloading}
            onClick={() => void handleImportZip()}
            className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-2 cursor-pointer"
          >
            <FolderArchive className="w-4 h-4 text-amber-400" />
            导入内核 .zip 包
          </button>

          <button
            onClick={() => void handlePickCustomExe()}
            className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            手动指定 chrome.exe
          </button>

          <button
            onClick={() =>
              void window.matrixApi.openExternal(
                'https://github.com/adryfish/fingerprint-chromium/releases'
              )
            }
            className="px-3 py-2 rounded-lg text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
          >
            开源内核发布页
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Cloud Drive Folder Card */}
      <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 space-y-3.5 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-base font-semibold text-zinc-100">
            <Cloud className="w-5 h-5 text-sky-400" />
            云盘（Google Drive 桌面版）
          </div>
          <span
            className={`px-2.5 py-1 rounded-full ${
              cloud?.effective ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400'
            }`}
          >
            {cloud?.effective ? '已识别云盘目录' : '未识别到云盘'}
          </span>
        </div>

        <p className="text-zinc-400 leading-relaxed">
          电脑安装并登录「Google Drive 桌面版」后，云盘会出现在资源管理器里（如 <code>G:\</code>）。
          发布台的「从云盘选择」会直接在该目录打开文件选择框，选中的文件按原路径使用，不会被复制、移动或删除。
          也可以手动指定其他网盘目录（OneDrive、百度网盘同步文件夹等）。
        </p>

        <div className="rounded-lg bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 font-mono text-zinc-200 break-all">
          {cloud?.effective ||
            '未找到 Google Drive 盘符，请先安装登录桌面版，或点击下方「选择云盘文件夹」手动指定'}
        </div>

        {cloud && cloud.detected.length > 0 && !cloud.configured && (
          <div className="text-zinc-500">自动检测到：{cloud.detected.join('　')}</div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleChooseCloudDir()}
            className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer"
          >
            选择云盘文件夹
          </button>
          {cloud?.configured && (
            <button
              type="button"
              onClick={() => void handleResetCloudDir()}
              className="px-3.5 py-2 rounded-lg text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              恢复自动检测
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              void window.matrixApi.openExternal('https://www.google.com/drive/download/')
            }
            className="px-3.5 py-2 rounded-lg text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
          >
            下载 Google Drive 桌面版
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        <p className="text-zinc-500 leading-relaxed">
          提示：桌面版默认的「串流」模式下，文件在被读取时才会下载，发布大视频时上传会先等待下载。
          想提速可在资源管理器里对素材文件夹右键 → 「Google Drive」→「脱机使用」。
        </p>
      </div>

      {/* Security & Concurrency Card */}
      <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-6 space-y-4 text-xs">
        <h2 className="text-sm font-semibold text-zinc-100">防风控保护与任务并发策略</h2>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-zinc-400 mb-1.5">
              自动发布最大并发浏览器窗口数 (建议 1 ~ 4)
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={settings.maxConcurrentTasks}
              onChange={async (e) => {
                const val = Math.max(1, Math.min(10, Number(e.target.value) || 2))
                await window.matrixApi.updateSettings({ maxConcurrentTasks: val })
                await onRefresh()
              }}
              className="w-40 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={settings.defaultCheckIpBeforeLaunch}
            onChange={async (e) => {
              await window.matrixApi.updateSettings({
                defaultCheckIpBeforeLaunch: e.target.checked
              })
              await onRefresh()
            }}
            className="accent-indigo-500"
          />
          <span className="text-zinc-200">
            启动环境前强制测试代理连通性（若代理失效则拦截启动，防止暴露本机真实 IP）
          </span>
        </label>

        <label className="flex items-center gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.keepBrowserOpenOnFail}
            onChange={async (e) => {
              await window.matrixApi.updateSettings({
                keepBrowserOpenOnFail: e.target.checked
              })
              await onRefresh()
            }}
            className="accent-indigo-500"
          />
          <span className="text-zinc-200">
            自动发布任务若异常中断时保留浏览器窗口不关闭，便于人工检查页面状态
          </span>
        </label>

        <div className="pt-3 border-t border-zinc-800 flex items-center justify-between">
          <div className="text-zinc-400">
            本地持久化数据总目录: <span className="font-mono text-zinc-300">{settings.dataDir}</span>
          </div>
          <button
            onClick={() => void window.matrixApi.openDataDir()}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            在资源管理器打开
          </button>
        </div>
      </div>
    </div>
  )
}
