import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Home,
  ShieldAlert,
  Rocket,
  CheckSquare,
  Square,
  FolderOpen,
  CheckCircle2,
  Loader2,
  ExternalLink,
  Flame,
  X
} from 'lucide-react'
import type {
  BrowserProfile,
  DramaPipelineProgress,
  ExtractedDramaInfo,
  PlatformDescriptor
} from '@shared/types'
import {
  buildCommissionFilterScript,
  buildYd126ExtractorScript
} from '@shared/yd126-extractor'
import type { ToastMessage } from '../App'

interface WebviewElement extends HTMLElement {
  getURL: () => string
  loadURL: (url: string) => Promise<void>
  goBack: () => void
  goForward: () => void
  canGoBack: () => boolean
  canGoForward: () => boolean
  reload: () => void
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>
}

interface DramaHallPageProps {
  profiles: BrowserProfile[]
  platforms: PlatformDescriptor[]
  onNavigateTasks: () => void
  notify: (type: ToastMessage['type'], text: string) => void
}

const HALL_HOME_URL = 'https://haiwai.yd126.com/h5/next/abroad/home'
const ACCOUNT_BIND_URL = 'https://haiwai.yd126.com/h5/next/abroad/account'

export function DramaHallPage({
  profiles,
  platforms,
  onNavigateTasks,
  notify
}: DramaHallPageProps): React.JSX.Element {
  const webviewRef = useRef<WebviewElement | null>(null)
  const [currentUrl, setCurrentUrl] = useState(HALL_HOME_URL)
  const [extracting, setExtracting] = useState(false)
  const [lastDrama, setLastDrama] = useState<ExtractedDramaInfo | null>(null)
  const [progress, setProgress] = useState<DramaPipelineProgress | null>(null)
  const [minCommission, setMinCommission] = useState<number>(60)
  const [commissionFilterActive, setCommissionFilterActive] = useState(false)
  const [filteringBusy, setFilteringBusy] = useState(false)

  // Pipeline Settings
  const [enableDeduplication, setEnableDeduplication] = useState(true)
  const [hideTitleOnTikTok, setHideTitleOnTikTok] = useState(true)
  const [shortCutMaxSeconds, setShortCutMaxSeconds] = useState(135)
  const [youtubeMergeEpisodes, setYoutubeMergeEpisodes] = useState(8)
  const [localEpisodesDir, setLocalEpisodesDir] = useState('')
  const [visibility, setVisibility] = useState<'public' | 'unlisted' | 'private'>('public')

  // Target Profiles Selection (persisted for 1-click daily workflow)
  const [selectedProfileIds, setSelectedProfileIds] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('mx_auto_drama_profiles') || '[]')
      if (Array.isArray(saved)) return new Set(saved)
    } catch {
      // ignore
    }
    return new Set()
  })
  const [overridePlatforms, setOverridePlatforms] = useState<Record<string, string>>({})

  useEffect(() => {
    void window.matrixApi.getDramaProgress().then(setProgress)
    const unsub = window.matrixApi.onDramaProgress((p) => {
      setProgress(p)
    })
    return () => unsub()
  }, [])

  useEffect(() => {
    const wv = webviewRef.current
    if (!wv) return

    const updateUrl = (): void => {
      try {
        const u = wv.getURL()
        if (u) setCurrentUrl(u)
      } catch {
        // ignore before dom-ready
      }
    }

    wv.addEventListener('did-navigate', updateUrl)
    wv.addEventListener('did-navigate-in-page', updateUrl)
    wv.addEventListener('dom-ready', updateUrl)
    return () => {
      wv.removeEventListener('did-navigate', updateUrl)
      wv.removeEventListener('did-navigate-in-page', updateUrl)
      wv.removeEventListener('dom-ready', updateUrl)
    }
  }, [])

  const isDetailPage = currentUrl.includes('taskDetail')

  const eligiblePlatforms = useMemo(() => {
    return platforms.filter((p) => ['tiktok', 'youtube', 'facebook'].includes(p.id))
  }, [platforms])

  const resolveTargetPlatform = (profile: BrowserProfile): string => {
    if (overridePlatforms[profile.id]) return overridePlatforms[profile.id]
    if (['tiktok', 'youtube', 'facebook'].includes(profile.platform)) return profile.platform
    return 'tiktok'
  }

  const toggleProfile = (id: string): void => {
    setSelectedProfileIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      localStorage.setItem('mx_auto_drama_profiles', JSON.stringify(Array.from(next)))
      return next
    })
  }

  const handleApplyCommissionFilter = async (rate: number | null): Promise<void> => {
    const wv = webviewRef.current
    if (!wv) return
    setFilteringBusy(true)
    try {
      const res = (await wv.executeJavaScript(
        buildCommissionFilterScript(rate),
        true
      )) as {
        ok?: boolean
        cleared?: boolean
        redirecting?: boolean
        matched?: number
        maxSeen?: number
        autoSwitchedTheater?: string
      }

      if (rate === null) {
        setCommissionFilterActive(false)
        notify('info', '已关闭高佣金筛选，恢复显示全部短剧')
        return
      }

      setCommissionFilterActive(true)
      if (res?.redirecting) {
        setTimeout(() => {
          void handleApplyCommissionFilter(rate)
        }, 1500)
        return
      }

      if (res?.matched && res.matched > 0) {
        notify(
          'success',
          res.autoSwitchedTheater
            ? `已自动为你定位到高佣剧场「${res.autoSwitchedTheater}」，筛出 ${res.matched} 部 ≥${rate}% 高佣金短剧（最高 ${res.maxSeen}%）！`
            : `筛选成功：本页找到 ${res.matched} 部 ≥${rate}% 高佣金短剧！`
        )
      } else {
        notify(
          'info',
          `当前所选条件下未发现 ≥${rate}% 的剧目（最高 ${res?.maxSeen || 0}%），可尝试调低比例或点击页内高佣剧场按钮`
        )
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setFilteringBusy(false)
    }
  }

  const handleOneClickRun = async (): Promise<void> => {
    const validTargets = Array.from(selectedProfileIds)
      .map((pid) => profiles.find((p) => p.id === pid))
      .filter((p): p is BrowserProfile => Boolean(p))
      .map((prof) => ({
        profileId: prof.id,
        platform: resolveTargetPlatform(prof)
      }))

    if (validTargets.length === 0) {
      notify('error', '请先在右下角勾选至少一个要自动发布的账号环境（TikTok / YouTube / Facebook）')
      return
    }

    const wv = webviewRef.current
    if (!wv) {
      notify('error', '选剧视图尚未就绪')
      return
    }

    setExtracting(true)
    try {
      notify('info', '正在自动采集当前短剧的三端专属推广链接、口令及分集视频源，请勿切换页面...')
      const needEps = validTargets.some((t) => t.platform === 'youtube')
        ? Math.max(3, youtubeMergeEpisodes)
        : 3
      const script = buildYd126ExtractorScript(needEps)
      const res = (await wv.executeJavaScript(script, true)) as {
        ok: boolean
        error?: string
        drama?: ExtractedDramaInfo
      }

      if (!res || !res.ok || !res.drama) {
        notify('error', res?.error || '未能提取短剧详情，请确认左侧已点进某部剧的「去推广赚钱」详情页')
        return
      }

      setLastDrama(res.drama)
      setExtracting(false)

      await window.matrixApi.startDramaPipeline({
        drama: res.drama,
        localEpisodesDir: localEpisodesDir.trim() || undefined,
        hideTitleOnTikTok,
        shortCutMaxSeconds,
        youtubeMergeEpisodes,
        enableDeduplication,
        visibility,
        targets: validTargets
      })

      notify(
        'success',
        `《${res.drama.title}》已完成全自动剪辑并移交浏览器自动上传，可在「任务队列」查看实时上传进度！`
      )
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setExtracting(false)
    }
  }

  const busy = extracting || Boolean(progress?.running)

  return (
    <div className="h-full flex flex-col gap-3 min-h-0">
      {/* Top Bar */}
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-lg font-semibold text-zinc-100 flex items-center gap-2">
            王牌智媒选剧 · 全自动剪辑发布工厂
            {isDetailPage ? (
              <span className="px-2.5 py-0.5 rounded-full text-xs bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-medium">
                ✓ 已进入短剧详情页 · 可一键全自动发布
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full text-xs bg-zinc-800 text-zinc-400 font-normal">
                请在左侧挑一部剧点击「去推广赚钱」进入详情页
              </span>
            )}
          </h1>
        </div>

        {progress?.stage === 'done' && (
          <button
            onClick={onNavigateTasks}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            前往任务队列查看浏览器上传进度
          </button>
        )}
      </div>

      {/* Split Workspace */}
      <div className="flex-1 grid grid-cols-12 gap-4 min-h-0">
        {/* Left Embedded Hall Webview (8 cols) */}
        <div className="col-span-8 rounded-2xl border border-zinc-800 bg-zinc-900/60 flex flex-col overflow-hidden min-h-0">
          {/* Mini Browser Toolbar */}
          <div className="px-3 py-2 border-b border-zinc-800 bg-zinc-900 flex items-center gap-2 text-xs shrink-0">
            <button
              title="后退"
              onClick={() => {
                try {
                  if (webviewRef.current?.canGoBack()) webviewRef.current.goBack()
                } catch {}
              }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              title="前进"
              onClick={() => {
                try {
                  if (webviewRef.current?.canGoForward()) webviewRef.current.goForward()
                } catch {}
              }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              title="刷新"
              onClick={() => {
                try {
                  webviewRef.current?.reload()
                } catch {}
              }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => void webviewRef.current?.loadURL(HALL_HOME_URL)}
              className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 cursor-pointer"
            >
              <Home className="w-3 h-3 text-indigo-400" />
              选剧大厅
            </button>
            <button
              title="发新剧场前建议先报备社媒账号防版权误伤"
              onClick={() => void webviewRef.current?.loadURL(ACCOUNT_BIND_URL)}
              className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 flex items-center gap-1 cursor-pointer shrink-0"
            >
              <ShieldAlert className="w-3 h-3" />
              账号报备
            </button>

            {/* High-Commission >=60% One-Click Filter */}
            <div className="flex items-center gap-1 bg-amber-950/40 border border-amber-500/40 rounded-lg px-2 py-0.5 shrink-0">
              <Flame className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-[11px] text-amber-200">佣金≥</span>
              <input
                type="number"
                min={10}
                max={95}
                value={minCommission}
                onChange={(e) => setMinCommission(Number(e.target.value) || 60)}
                className="w-10 bg-zinc-950 border border-amber-500/30 rounded px-1 py-0.5 text-center font-mono text-[11px] text-amber-200 outline-none"
              />
              <span className="text-[11px] text-amber-200">%</span>
              <button
                type="button"
                disabled={filteringBusy}
                onClick={() => void handleApplyCommissionFilter(minCommission)}
                className="ml-1 px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-[11px] cursor-pointer"
              >
                {filteringBusy ? '扫描中...' : '筛选高佣'}
              </button>
              {commissionFilterActive && (
                <button
                  type="button"
                  title="取消高佣筛选"
                  onClick={() => void handleApplyCommissionFilter(null)}
                  className="p-0.5 rounded hover:bg-zinc-800 text-amber-300 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex-1 bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-1 font-mono text-[11px] text-zinc-400 truncate">
              {currentUrl}
            </div>
          </div>

          {/* Embedded Webview */}
          <div className="flex-1 min-h-0 bg-white">
            {React.createElement('webview', {
              ref: webviewRef,
              src: HALL_HOME_URL,
              partition: 'persist:yd126',
              allowpopups: 'true',
              style: { width: '100%', height: '100%' }
            })}
          </div>
        </div>

        {/* Right Full-Auto Pipeline Control Panel (4 cols) */}
        <div className="col-span-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 flex flex-col justify-between overflow-y-auto gap-4 text-xs">
          <div className="space-y-3.5">
            {/* Big Primary Action Button */}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleOneClickRun()}
              className={`w-full py-3.5 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 shadow-lg transition cursor-pointer ${
                isDetailPage
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-600/25'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/20'
              } disabled:opacity-50`}
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Rocket className="w-4 h-4" />
              )}
              {extracting
                ? '正在自动提取三端链接口令与剧集...'
                : progress?.running
                  ? '正在全自动下载与 FFmpeg 剪辑中...'
                  : '选定此剧 · 一键全自动剪辑并发布'}
            </button>

            {/* Live Pipeline Progress Box */}
            {progress && progress.stage !== 'idle' && (
              <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className={`font-medium ${
                      progress.stage === 'error'
                        ? 'text-rose-400'
                        : progress.stage === 'done'
                          ? 'text-emerald-400'
                          : 'text-sky-300'
                    }`}
                  >
                    {progress.stage === 'done' && (
                      <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />
                    )}
                    {progress.message}
                  </span>
                  <span className="font-mono text-zinc-400">{progress.percent}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      progress.stage === 'error'
                        ? 'bg-rose-500'
                        : progress.stage === 'done'
                          ? 'bg-emerald-500'
                          : 'bg-sky-500'
                    }`}
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
                {progress.logs.length > 0 && (
                  <div className="max-h-24 overflow-y-auto font-mono text-[10px] text-zinc-400 space-y-0.5 pt-1">
                    {progress.logs.slice(-5).map((line, i) => (
                      <div key={i} className="truncate">
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Extracted Summary Preview */}
            {lastDrama && (
              <div className="p-3 rounded-xl bg-indigo-950/20 border border-indigo-500/25 space-y-1 text-[11px]">
                <div className="font-semibold text-indigo-200 truncate">
                  最近采集：{lastDrama.title}
                </div>
                <div className="text-zinc-400 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>直连集数: {lastDrama.episodeVideoUrls.length} 集</span>
                  {lastDrama.spreadByPlatform.tiktok?.promoCode && (
                    <span>TK口令: {lastDrama.spreadByPlatform.tiktok.promoCode}</span>
                  )}
                  {lastDrama.spreadByPlatform.youtube?.promoCode && (
                    <span>YT口令: {lastDrama.spreadByPlatform.youtube.promoCode}</span>
                  )}
                  {lastDrama.spreadByPlatform.facebook?.promoCode && (
                    <span>FB口令: {lastDrama.spreadByPlatform.facebook.promoCode}</span>
                  )}
                </div>
              </div>
            )}

            {/* Auto Cut & Deduplication Rules */}
            <div className="p-3.5 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-2.5">
              <div className="font-semibold text-zinc-200">全自动剪辑与平台规则</div>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableDeduplication}
                  onChange={(e) => setEnableDeduplication(e.target.checked)}
                  className="mt-0.5 accent-emerald-500"
                />
                <span className="text-zinc-300 leading-snug">
                  开启 <code>FFmpeg</code> 深度防搬运去重（4% 画幅微裁切 + 调色 + 1.03x 微倍速 + 清除原片元数据）
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hideTitleOnTikTok}
                  onChange={(e) => setHideTitleOnTikTok(e.target.checked)}
                  className="mt-0.5 accent-emerald-500"
                />
                <span className="text-zinc-300 leading-snug">
                  TikTok 自动隐藏原剧名主推口令（防观众搜盗版，保障口令归因收益）
                </span>
              </label>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    TK / FB 切片上限(秒)
                  </label>
                  <input
                    type="number"
                    min={45}
                    max={175}
                    value={shortCutMaxSeconds}
                    onChange={(e) => setShortCutMaxSeconds(Number(e.target.value) || 135)}
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    YouTube 合并免费集数
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={20}
                    value={youtubeMergeEpisodes}
                    onChange={(e) => setYoutubeMergeEpisodes(Number(e.target.value) || 8)}
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">发布可见性</label>
                  <select
                    value={visibility}
                    onChange={(e) =>
                      setVisibility(e.target.value as 'public' | 'unlisted' | 'private')
                    }
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1.5 text-zinc-100"
                  >
                    <option value="public">公开 (Public)</option>
                    <option value="unlisted">不公开 (Unlisted)</option>
                    <option value="private">私密测试 (Private)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    外链网盘剧兜底目录
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      const dir = await window.matrixApi.pickDirectory('选择已下载的剧集原片文件夹')
                      if (dir) setLocalEpisodesDir(dir)
                    }}
                    className="w-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg px-2 py-1.5 text-zinc-300 flex items-center justify-center gap-1 truncate cursor-pointer"
                  >
                    <FolderOpen className="w-3 h-3 shrink-0 text-sky-400" />
                    <span className="truncate">
                      {localEpisodesDir ? localEpisodesDir.split(/[\\/]/).pop() : '自动在线拉取'}
                    </span>
                  </button>
                </div>
              </div>
              {localEpisodesDir && (
                <div className="flex items-center justify-between text-[10px] text-sky-300">
                  <span className="truncate">已指定本地素材: {localEpisodesDir}</span>
                  <button
                    type="button"
                    onClick={() => setLocalEpisodesDir('')}
                    className="text-zinc-400 hover:text-white ml-2 shrink-0 cursor-pointer"
                  >
                    恢复在线下载
                  </button>
                </div>
              )}
            </div>

            {/* Target Profiles Multi-select */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-200">
                  勾选目标发布环境 ({selectedProfileIds.size} 个已选)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const all = new Set(profiles.map((p) => p.id))
                    setSelectedProfileIds(all)
                    localStorage.setItem('mx_auto_drama_profiles', JSON.stringify(Array.from(all)))
                  }}
                  className="text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  全选
                </button>
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                {profiles.length === 0 ? (
                  <div className="py-6 text-center text-zinc-500">
                    请先在「环境管理」中新建并登录你的社媒账号环境
                  </div>
                ) : (
                  profiles.map((prof) => {
                    const checked = selectedProfileIds.has(prof.id)
                    const plat = resolveTargetPlatform(prof)
                    return (
                      <div
                        key={prof.id}
                        onClick={() => toggleProfile(prof.id)}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                          checked
                            ? 'bg-emerald-600/15 border-emerald-500/40'
                            : 'bg-zinc-950/60 border-zinc-800 hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-zinc-600 shrink-0" />
                          )}
                          <span className="truncate font-medium text-zinc-100">
                            #{prof.serialNumber} {prof.name}
                          </span>
                        </div>
                        <select
                          value={plat}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setOverridePlatforms((prev) => ({
                              ...prev,
                              [prof.id]: e.target.value
                            }))
                          }
                          className="bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-[11px] text-zinc-200 outline-none"
                        >
                          {eligiblePlatforms.map((pl) => (
                            <option key={pl.id} value={pl.id}>
                              {pl.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
