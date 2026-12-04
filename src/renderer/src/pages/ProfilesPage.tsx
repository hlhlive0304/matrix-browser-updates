import React, { useMemo, useState } from 'react'
import {
  Plus,
  Play,
  Square,
  Edit3,
  Trash2,
  FolderOpen,
  Cookie,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  Shield,
  Send,
  LayoutGrid,
  CheckSquare,
  Languages
} from 'lucide-react'
import type {
  BrowserProfile,
  CreateProfileInput,
  InlineProxy,
  KernelInfo,
  PlatformDescriptor,
  ProxyCheckResult,
  ProxyConfig
} from '@shared/types'
import type { ToastMessage } from '../App'

interface ProfilesPageProps {
  profiles: BrowserProfile[]
  proxies: ProxyConfig[]
  platforms: PlatformDescriptor[]
  kernelInfo: KernelInfo | null
  onRefresh: () => void
  onNavigatePublish: () => void
  notify: (type: ToastMessage['type'], text: string) => void
}

export function ProfilesPage({
  profiles,
  proxies,
  platforms,
  kernelInfo,
  onRefresh,
  onNavigatePublish,
  notify
}: ProfilesPageProps): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [platformFilter, setPlatformFilter] = useState<string>('all')
  const [groupFilter, setGroupFilter] = useState<string>('all')
  const [launchingId, setLaunchingId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [batchBusy, setBatchBusy] = useState(false)
  const [tilingBusy, setTilingBusy] = useState(false)

  // Modal states
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingProfile, setEditingProfile] = useState<BrowserProfile | null>(null)
  const [cookieModalProfile, setCookieModalProfile] = useState<BrowserProfile | null>(null)
  const [cookieJsonText, setCookieJsonText] = useState('')
  const [cookieBusy, setCookieBusy] = useState(false)

  const groups = useMemo(() => {
    const set = new Set<string>()
    profiles.forEach((p) => {
      if (p.groupName) set.add(p.groupName)
    })
    return Array.from(set)
  }, [profiles])

  const filteredProfiles = useMemo(() => {
    return profiles.filter((p) => {
      if (platformFilter !== 'all' && p.platform !== platformFilter) return false
      if (groupFilter !== 'all' && p.groupName !== groupFilter) return false
      if (search.trim()) {
        const q = search.toLowerCase()
        const hay = `${p.serialNumber} ${p.name} ${p.accountUsername || ''} ${p.notes || ''} ${p.lastExitIp || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [profiles, platformFilter, groupFilter, search])

  const handleOpenManual = async (profile: BrowserProfile): Promise<void> => {
    setLaunchingId(profile.id)
    try {
      await window.matrixApi.launchManual(profile.id)
      notify(
        'success',
        `环境「${profile.name}」已以纯净无痕模式启动，首次登录后会话将永久保存在本地目录`
      )
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setLaunchingId(null)
    }
  }

  const handleStop = async (profile: BrowserProfile): Promise<void> => {
    try {
      await window.matrixApi.stopProfile(profile.id)
      notify('info', `环境「${profile.name}」已关闭`)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleToggleChineseMode = async (profile: BrowserProfile): Promise<void> => {
    const nextMode = profile.fingerprint.uiLanguageMode === 'zh' ? 'ip' : 'zh'
    try {
      await window.matrixApi.updateProfile({
        id: profile.id,
        fingerprint: {
          ...profile.fingerprint,
          uiLanguageMode: nextMode
        }
      })
      const isOpen = profile.runtimeStatus && profile.runtimeStatus !== 'stopped'
      if (nextMode === 'zh') {
        notify(
          'success',
          isOpen
            ? `已开启「${profile.name}」中文模式！关闭重开该窗口即可变中文菜单（网页内也可直接点左上角书签栏『🇨🇳 点击转中文』）`
            : `已将「${profile.name}」切换为中文界面模式，打开后菜单为中文且书签栏自带『🇨🇳 点击转中文』按钮`
        )
      } else {
        notify('info', `已将「${profile.name}」恢复为原版跟随 IP 英文界面`)
      }
      onRefresh()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const runningCount = useMemo(
    () => profiles.filter((p) => p.runtimeStatus && p.runtimeStatus !== 'stopped').length,
    [profiles]
  )

  const allFilteredSelected =
    filteredProfiles.length > 0 && filteredProfiles.every((p) => selectedIds.has(p.id))

  const toggleSelectAllFiltered = (): void => {
    if (allFilteredSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(filteredProfiles.map((p) => p.id)))
    }
  }

  const toggleSelectRow = (id: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleBatchOpen = async (): Promise<void> => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) {
      notify('info', '请先在下方列表左侧勾选要同时打开的环境')
      return
    }
    setBatchBusy(true)
    try {
      const res = await window.matrixApi.launchBatchManual(ids)
      if (res.errors.length > 0) {
        notify(
          'error',
          `已启动 ${res.launched} 个窗口，${res.errors.length} 个失败（首条原因: ${res.errors[0].name} - ${res.errors[0].error}）`
        )
      } else {
        notify(
          'success',
          `批量多开完成：成功启动 ${res.launched} 个独立窗口${res.skipped > 0 ? `（${res.skipped} 个已在运行）` : ''}`
        )
      }
      onRefresh()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBatchBusy(false)
    }
  }

  const handleStopAllOrSelected = async (): Promise<void> => {
    setBatchBusy(true)
    try {
      const selectedRunning = Array.from(selectedIds).filter((id) => {
        const p = profiles.find((x) => x.id === id)
        return p?.runtimeStatus && p.runtimeStatus !== 'stopped'
      })
      const closedCount = await window.matrixApi.stopBatchProfiles(
        selectedRunning.length > 0 ? selectedRunning : undefined
      )
      notify('info', `已一键安全关闭 ${closedCount} 个运行中的浏览器窗口`)
      onRefresh()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBatchBusy(false)
    }
  }

  const handleTileWindows = async (): Promise<void> => {
    setTilingBusy(true)
    try {
      const count = await window.matrixApi.tileWindows()
      if (count > 0) {
        notify('success', `已将桌面上 ${count} 个独立浏览器窗口自动按网格平铺排列`)
      } else {
        notify('info', '当前未检测到已打开的环境浏览器窗口，请先打开环境窗口')
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setTilingBusy(false)
    }
  }

  const handleDelete = async (profile: BrowserProfile): Promise<void> => {
    if (!window.confirm(`确定要删除环境「#${profile.serialNumber} ${profile.name}」及其本地缓存目录吗？`)) {
      return
    }
    try {
      await window.matrixApi.deleteProfile(profile.id, true)
      notify('info', `已删除环境「${profile.name}」`)
      onRefresh()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleImportCookies = async (): Promise<void> => {
    if (!cookieModalProfile || !cookieJsonText.trim()) return
    setCookieBusy(true)
    try {
      const count = await window.matrixApi.importCookies(
        cookieModalProfile.id,
        cookieJsonText.trim()
      )
      notify('success', `成功向「${cookieModalProfile.name}」导入并固化 ${count} 条 Cookie`)
      setCookieModalProfile(null)
      setCookieJsonText('')
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setCookieBusy(false)
    }
  }

  const handleExportCookies = async (profile: BrowserProfile): Promise<void> => {
    setCookieBusy(true)
    try {
      const json = await window.matrixApi.exportCookies(profile.id)
      setCookieJsonText(json)
      notify('success', '已读取当前环境持久化的全部 Cookie，可直接复制备份')
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setCookieBusy(false)
    }
  }

  const renderPlatformBadge = (platformId: string): React.JSX.Element => {
    const found = platforms.find((p) => p.id === platformId)
    if (platformId === 'youtube') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-medium bg-red-500/15 text-red-300 border border-red-500/30">
          <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
          YouTube
        </span>
      )
    }
    if (platformId === 'tiktok') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
          TikTok
        </span>
      )
    }
    if (platformId === 'facebook') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-medium bg-blue-500/15 text-blue-300 border border-blue-500/30">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
          Facebook
        </span>
      )
    }
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium bg-zinc-800 text-zinc-300">
        {found?.name || '多平台通用'}
      </span>
    )
  }

  const renderProxySummary = (p: BrowserProfile): React.JSX.Element => {
    if (p.proxyMode === 'none') {
      return <span className="text-xs text-zinc-500">本机直连 (无代理)</span>
    }
    let label = ''
    if (p.proxyMode === 'saved' && p.proxyId) {
      const saved = proxies.find((x) => x.id === p.proxyId)
      label = saved ? `${saved.protocol.toUpperCase()} · ${saved.host}:${saved.port}` : '关联代理缺失'
    } else if (p.proxyMode === 'custom' && p.customProxy) {
      label = `${p.customProxy.protocol.toUpperCase()} · ${p.customProxy.host}:${p.customProxy.port}`
    }
    return (
      <div>
        <div className="text-xs font-mono text-zinc-200">{label}</div>
        {p.lastExitIp ? (
          <div className="text-[11px] text-emerald-400 mt-0.5">
            出口: {p.lastExitIp} {p.lastCountry ? `(${p.lastCountry})` : ''}
          </div>
        ) : (
          <div className="text-[11px] text-zinc-500 mt-0.5">启动时自动校验并对齐时区</div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">防关联环境管理</h1>
          <p className="text-xs text-zinc-400 mt-1">
            每个环境拥有独立的本地数据目录、恒定的硬件指纹种子与专属代理隧道；首次点击「打开」手动登录一次即可永久复用登录态
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            disabled={batchBusy}
            onClick={() => void handleBatchOpen()}
            className="px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {batchBusy ? '批量处理中...' : `批量全开 (${selectedIds.size})`}
          </button>

          <button
            disabled={tilingBusy}
            onClick={() => void handleTileWindows()}
            className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700/80 text-zinc-200 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
            {tilingBusy ? '排列中...' : '一键排列窗口'}
          </button>

          {runningCount > 0 && (
            <button
              disabled={batchBusy}
              onClick={() => void handleStopAllOrSelected()}
              className="px-3 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              一键全关 ({runningCount})
            </button>
          )}

          <button
            onClick={onNavigatePublish}
            className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium flex items-center gap-2 transition cursor-pointer"
          >
            <Send className="w-3.5 h-3.5 text-indigo-400" />
            去自动发布台
          </button>
          <button
            onClick={() => {
              setEditingProfile(null)
              setEditorOpen(true)
            }}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg shadow-indigo-600/20 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            新建独立环境
          </button>
        </div>
      </div>

      {/* Stats Strip */}
      <div className="grid grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800/80">
          <div className="text-xs text-zinc-400">环境总数</div>
          <div className="text-2xl font-bold text-zinc-100 mt-1">{profiles.length}</div>
        </div>
        <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800/80">
          <div className="text-xs text-zinc-400">当前运行中窗口</div>
          <div className="text-2xl font-bold text-indigo-400 mt-1">
            {profiles.filter((p) => p.runtimeStatus && p.runtimeStatus !== 'stopped').length}
          </div>
        </div>
        <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800/80">
          <div className="text-xs text-zinc-400">已记录使用/登录环境</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1">
            {profiles.filter((p) => p.authStatus === 'logged_in' || p.lastOpenedAt).length}
          </div>
        </div>
        <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800/80">
          <div className="text-xs text-zinc-400">底层指纹隔离模式</div>
          <div className="text-sm font-semibold text-zinc-200 mt-2 flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-emerald-400" />
            {kernelInfo?.activeEngine === 'fingerprint-chromium'
              ? 'C++ 硬件级种子隔离'
              : '独立目录 + 参数隔离'}
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-zinc-900/50 p-3 rounded-xl border border-zinc-800/80">
        <div className="flex items-center gap-2">
          {['all', ...platforms.map((p) => p.id), 'multi'].map((pid) => {
            const label =
              pid === 'all'
                ? '全部平台'
                : pid === 'multi'
                  ? '通用多开'
                  : platforms.find((x) => x.id === pid)?.name || pid
            return (
              <button
                key={pid}
                onClick={() => setPlatformFilter(pid)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                  platformFilter === pid
                    ? 'bg-indigo-600 text-white'
                    : 'bg-zinc-800/70 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            )
          })}

          {groups.length > 1 && (
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="ml-2 bg-zinc-800 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 outline-none"
            >
              <option value="all">所有分组</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  分组: {g}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="relative w-64">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索序号、名称、账号、出口 IP..."
            className="w-full bg-zinc-950 border border-zinc-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-indigo-500 outline-none"
          />
        </div>
      </div>

      {/* Profiles Table */}
      <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/40 overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900/80 text-[11px] uppercase tracking-wider text-zinc-400">
              <th className="py-3 pl-4 pr-2 w-10">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAllFiltered}
                  className="rounded accent-indigo-500 cursor-pointer"
                />
              </th>
              <th className="py-3 px-3 w-16">序号</th>
              <th className="py-3 px-4">环境名称 / 账号</th>
              <th className="py-3 px-4">主平台</th>
              <th className="py-3 px-4">代理隧道 & 出口 IP</th>
              <th className="py-3 px-4">恒定硬件指纹 & 时区</th>
              <th className="py-3 px-4">状态</th>
              <th className="py-3 px-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 text-sm">
            {filteredProfiles.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-16 text-center text-zinc-500 text-xs">
                  暂无浏览器环境，点击右上角「新建独立环境」创建你的第一个防关联账号窗口
                </td>
              </tr>
            ) : (
              filteredProfiles.map((p) => {
                const isRunning = p.runtimeStatus && p.runtimeStatus !== 'stopped'
                const isLaunching = launchingId === p.id
                const isSelected = selectedIds.has(p.id)
                return (
                  <tr
                    key={p.id}
                    className={`transition ${
                      isSelected ? 'bg-indigo-600/10 hover:bg-indigo-600/15' : 'hover:bg-zinc-800/30'
                    }`}
                  >
                    <td className="py-3.5 pl-4 pr-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectRow(p.id)}
                        className="rounded accent-indigo-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-3.5 px-3">
                      <span className="inline-flex items-center justify-center min-w-7 h-7 px-1.5 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 text-white font-mono text-xs font-bold shadow-xs">
                        #{p.serialNumber}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-zinc-100 text-sm flex items-center gap-2">
                        {p.name}
                        <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] text-zinc-400 font-normal">
                          {p.groupName}
                        </span>
                      </div>
                      {p.accountUsername && (
                        <div className="text-xs text-zinc-400 mt-0.5">{p.accountUsername}</div>
                      )}
                      {p.notes && (
                        <div className="text-[11px] text-zinc-500 mt-0.5 truncate max-w-xs">
                          {p.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4">{renderPlatformBadge(p.platform)}</td>
                    <td className="py-3.5 px-4">{renderProxySummary(p)}</td>
                    <td className="py-3.5 px-4">
                      <div className="text-xs font-mono text-zinc-300">
                        Seed: {p.fingerprint.seed}
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        {p.fingerprint.timezone} · {p.fingerprint.language}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {p.runtimeStatus === 'running_manual' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                          纯净窗口运行中
                        </span>
                      ) : p.runtimeStatus === 'running_automation' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-violet-400 font-medium">
                          <span className="w-2 h-2 rounded-full bg-violet-400 animate-ping" />
                          自动发布执行中
                        </span>
                      ) : p.authStatus === 'logged_in' || p.lastOpenedAt ? (
                        <span className="inline-flex items-center gap-1 text-xs text-zinc-300">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          会话已持久化
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
                          <Clock className="w-3.5 h-3.5" />
                          待首次打开登录
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          title="一键切换中文浏览器界面 / 恢复原版英文"
                          onClick={() => void handleToggleChineseMode(p)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 border transition cursor-pointer ${
                            p.fingerprint.uiLanguageMode === 'zh'
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 border-zinc-700/80'
                          }`}
                        >
                          <Languages className="w-3.5 h-3.5" />
                          {p.fingerprint.uiLanguageMode === 'zh' ? '已转中文' : '转中文'}
                        </button>

                        {isRunning ? (
                          <button
                            onClick={() => void handleStop(p)}
                            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            关闭
                          </button>
                        ) : (
                          <button
                            disabled={isLaunching}
                            onClick={() => void handleOpenManual(p)}
                            className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                          >
                            {isLaunching ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current" />
                            )}
                            {isLaunching ? '校验启动...' : '打开'}
                          </button>
                        )}

                        <button
                          title="编辑环境与指纹代理"
                          onClick={() => {
                            setEditingProfile(p)
                            setEditorOpen(true)
                          }}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          title="导入 / 导出 Cookie"
                          onClick={() => {
                            setCookieModalProfile(p)
                            setCookieJsonText('')
                          }}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-300 hover:bg-zinc-800 transition cursor-pointer"
                        >
                          <Cookie className="w-4 h-4" />
                        </button>
                        <button
                          title="打开本地独立环境缓存目录"
                          onClick={() => void window.matrixApi.openProfileFolder(p.id)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
                        >
                          <FolderOpen className="w-4 h-4" />
                        </button>
                        <button
                          title="删除环境"
                          onClick={() => void handleDelete(p)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-zinc-800 transition cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Create / Edit Profile Modal */}
      {editorOpen && (
        <ProfileEditorModal
          initial={editingProfile}
          proxies={proxies}
          platforms={platforms}
          onClose={() => setEditorOpen(false)}
          onSaved={() => {
            setEditorOpen(false)
            onRefresh()
          }}
          notify={notify}
        />
      )}

      {/* Cookie Import / Export Modal */}
      {cookieModalProfile && (
        <div className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl bg-zinc-900 border border-zinc-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-100">
                Cookie 管理 — {cookieModalProfile.name}
              </h3>
              <button
                onClick={() => setCookieModalProfile(null)}
                className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                关闭
              </button>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              支持导入标准 JSON 数组格式 Cookie（兼容 Cookie-Editor / EditThisCookie），也支持将当前环境已登录固化的 Cookie 导出备份。请确保操作时该环境窗口处于关闭状态。
            </p>
            <textarea
              rows={9}
              value={cookieJsonText}
              onChange={(e) => setCookieJsonText(e.target.value)}
              placeholder='[{"name": "SID", "value": "...", "domain": ".youtube.com", "path": "/"}]'
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 font-mono text-xs text-zinc-200 outline-none focus:border-indigo-500"
            />
            <div className="flex items-center justify-between pt-1">
              <button
                disabled={cookieBusy}
                onClick={() => void handleExportCookies(cookieModalProfile)}
                className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 transition cursor-pointer"
              >
                {cookieBusy ? '读取中...' : '导出当前环境 Cookie'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCookieModalProfile(null)}
                  className="px-3.5 py-2 rounded-lg bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
                >
                  取消
                </button>
                <button
                  disabled={cookieBusy || !cookieJsonText.trim()}
                  onClick={() => void handleImportCookies()}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                >
                  {cookieBusy ? '写入中...' : '导入并持久化'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface ProfileEditorModalProps {
  initial: BrowserProfile | null
  proxies: ProxyConfig[]
  platforms: PlatformDescriptor[]
  onClose: () => void
  onSaved: () => void
  notify: (type: ToastMessage['type'], text: string) => void
}

function ProfileEditorModal({
  initial,
  proxies,
  platforms,
  onClose,
  onSaved,
  notify
}: ProfileEditorModalProps): React.JSX.Element {
  const [name, setName] = useState(initial?.name || '')
  const [groupName, setGroupName] = useState(initial?.groupName || '默认分组')
  const [platform, setPlatform] = useState(initial?.platform || 'multi')
  const [accountUsername, setAccountUsername] = useState(initial?.accountUsername || '')
  const [notes, setNotes] = useState(initial?.notes || '')
  const [proxyMode, setProxyMode] = useState<'none' | 'saved' | 'custom'>(
    initial?.proxyMode || (proxies.length > 0 ? 'saved' : 'none')
  )
  const [proxyId, setProxyId] = useState(initial?.proxyId || proxies[0]?.id || '')
  const [customProtocol, setCustomProtocol] = useState<InlineProxy['protocol']>(
    initial?.customProxy?.protocol || 'socks5'
  )
  const [customHost, setCustomHost] = useState(initial?.customProxy?.host || '')
  const [customPort, setCustomPort] = useState(
    initial?.customProxy?.port ? String(initial.customProxy.port) : ''
  )
  const [customUser, setCustomUser] = useState(initial?.customProxy?.username || '')
  const [customPass, setCustomPass] = useState(initial?.customProxy?.password || '')
  const [quickPasteProxy, setQuickPasteProxy] = useState('')
  const [checkingProxy, setCheckingProxy] = useState(false)
  const [proxyCheckRes, setProxyCheckRes] = useState<ProxyCheckResult | null>(null)

  // Fingerprint fields
  const [seed, setSeed] = useState<number>(
    initial?.fingerprint.seed || Math.floor(100_000_000 + Math.random() * 2_000_000_000)
  )
  const [osVersion, setOsVersion] = useState(initial?.fingerprint.osVersion || '10.0.22631')
  const [autoMatchIpLocale, setAutoMatchIpLocale] = useState(
    initial?.fingerprint.autoMatchIpLocale ?? true
  )
  const [timezone, setTimezone] = useState(initial?.fingerprint.timezone || 'America/New_York')
  const [language, setLanguage] = useState(initial?.fingerprint.language || 'en-US')
  const [webrtcPolicy, setWebrtcPolicy] = useState<'proxy_only' | 'disabled'>(
    initial?.fingerprint.webrtcPolicy || 'proxy_only'
  )
  const [startupUrlsText, setStartupUrlsText] = useState(
    initial?.fingerprint.startupUrls?.join('\n') || 'https://www.google.com'
  )
  const [platformExtra, setPlatformExtra] = useState<Record<string, string>>(
    initial?.platformExtra || {}
  )

  const selectedPlatformDesc = platforms.find((p) => p.id === platform)

  const handleQuickParse = (raw: string): void => {
    setQuickPasteProxy(raw)
    const trimmed = raw.trim()
    if (!trimmed) return
    if (/^(socks5|https?):\/\//i.test(trimmed)) {
      try {
        const u = new URL(trimmed)
        setCustomProtocol(u.protocol.replace(':', '').toLowerCase() as InlineProxy['protocol'])
        setCustomHost(u.hostname)
        setCustomPort(u.port)
        setCustomUser(decodeURIComponent(u.username || ''))
        setCustomPass(decodeURIComponent(u.password || ''))
        return
      } catch {
        // ignore
      }
    }
    const parts = trimmed.split(':')
    if (parts.length >= 2) {
      setCustomHost(parts[0].trim())
      setCustomPort(parts[1].trim())
      if (parts[2] !== undefined) setCustomUser(parts[2].trim())
      if (parts[3] !== undefined) setCustomPass(parts.slice(3).join(':').trim())
    }
  }

  const handleTestCustomProxy = async (): Promise<void> => {
    if (!customHost.trim() || !Number(customPort)) {
      notify('error', '请先填写代理主机与端口')
      return
    }
    setCheckingProxy(true)
    setProxyCheckRes(null)
    try {
      const res = await window.matrixApi.checkInlineProxy({
        protocol: customProtocol,
        host: customHost.trim(),
        port: Number(customPort),
        username: customUser.trim() || undefined,
        password: customPass.trim() || undefined
      })
      setProxyCheckRes(res)
      if (res.ok && autoMatchIpLocale) {
        if (res.timezone) setTimezone(res.timezone)
        if (res.lang) setLanguage(res.lang)
      }
    } finally {
      setCheckingProxy(false)
    }
  }

  const handleSave = async (): Promise<void> => {
    let customProxy: InlineProxy | undefined
    if (proxyMode === 'custom') {
      if (!customHost.trim() || !Number(customPort)) {
        notify('error', '自定义代理模式下请完整填写代理服务器地址与端口')
        return
      }
      customProxy = {
        protocol: customProtocol,
        host: customHost.trim(),
        port: Number(customPort),
        username: customUser.trim() || undefined,
        password: customPass.trim() || undefined
      }
    }

    const urls = startupUrlsText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean)

    const payload: CreateProfileInput = {
      name: name.trim() || `${selectedPlatformDesc?.name || '矩阵'}账号`,
      groupName,
      platform,
      accountUsername,
      notes,
      proxyMode,
      proxyId: proxyMode === 'saved' ? proxyId : undefined,
      customProxy,
      platformExtra,
      fingerprint: {
        seed,
        osPlatform: 'windows',
        osVersion,
        brand: 'Chrome',
        autoMatchIpLocale,
        timezone,
        language,
        acceptLanguage: `${language},en;q=0.9`,
        webrtcPolicy,
        ...(urls.length > 0 ? { startupUrls: urls } : {})
      }
    }

    try {
      if (initial) {
        await window.matrixApi.updateProfile({ id: initial.id, ...payload })
        notify('success', `已更新环境「${payload.name}」`)
      } else {
        await window.matrixApi.createProfile(payload)
        notify('success', `已创建独立防关联环境「${payload.name}」`)
      }
      onSaved()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">
            {initial ? `编辑环境 #${initial.serialNumber}` : '新建独立防关联环境'}
          </h2>
          <button onClick={onClose} className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer">
            关闭
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {/* Basic Info */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-zinc-400 mb-1.5">环境名称 *</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：美区 YouTube 科技号 01"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1.5">环境分组</label>
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="默认分组"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1.5">已识别登录的平台（自动）</label>
              <div className="w-full min-h-[38px] bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-300 flex items-center gap-1.5 flex-wrap">
                {(initial?.detectedPlatforms || []).length > 0 ? (
                  (initial?.detectedPlatforms || []).map((pid) => (
                    <span
                      key={pid}
                      className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[11px]"
                    >
                      {platforms.find((p) => p.id === pid)?.name || pid}
                      {initial?.detectedAccounts?.[pid] ? ` · ${initial.detectedAccounts[pid]}` : ''}
                    </span>
                  ))
                ) : (
                  <span className="text-zinc-500 text-[11px]">
                    保存后点「打开」登录 YouTube / TikTok / Facebook，登录成功会自动识别并记录，一个环境可同时发 3 个平台
                  </span>
                )}
              </div>
            </div>
            <div>
              <label className="block text-zinc-400 mb-1.5">账号备注 (方便列表区分，不用于自动填密)</label>
              <input
                value={accountUsername}
                onChange={(e) => setAccountUsername(e.target.value)}
                placeholder="如：brand_us_01@gmail.com"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {/* Advanced per-platform fields: normally auto-filled after login, only needed for overrides (e.g. Facebook Page URL) */}
          <details className="rounded-xl bg-zinc-950/50 border border-zinc-800 px-3.5 py-2.5">
            <summary className="cursor-pointer text-zinc-400">
              高级设置：手动指定各平台专属信息（一般无需填写，登录后会自动识别）
            </summary>
            <div className="mt-3 space-y-3">
          {platforms.flatMap((pl) => pl.extraAccountFields || []).map((field) => (
            <div key={field.key} className="p-3.5 rounded-xl bg-indigo-950/20 border border-indigo-500/20">
              <label className="block text-indigo-300 font-medium mb-1">{field.label}</label>
              <input
                value={platformExtra[field.key] || ''}
                onChange={(e) =>
                  setPlatformExtra((prev) => ({ ...prev, [field.key]: e.target.value }))
                }
                placeholder={field.placeholder}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none focus:border-indigo-500"
              />
              {field.description && (
                <div className="text-[11px] text-zinc-400 mt-1">{field.description}</div>
              )}
            </div>
          ))}
            </div>
          </details>

          {/* Proxy Config */}
          <div className="p-4 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-200">独立代理隧道配置 (支持带账密 SOCKS5 / HTTP)</span>
              <div className="flex gap-1.5">
                {(
                  [
                    ['custom', '单环境独立填写'],
                    ['saved', '从代理池选择'],
                    ['none', '本机直连']
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setProxyMode(mode)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                      proxyMode === mode
                        ? 'bg-indigo-600 text-white'
                        : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {proxyMode === 'saved' && (
              <div>
                {proxies.length === 0 ? (
                  <div className="text-amber-400 text-xs">
                    代理池目前为空，请切换到「单环境独立填写」或先在左侧「代理 IP 池」批量导入
                  </div>
                ) : (
                  <select
                    value={proxyId}
                    onChange={(e) => setProxyId(e.target.value)}
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none"
                  >
                    {proxies.map((px) => (
                      <option key={px.id} value={px.id}>
                        {px.name} ({px.protocol.toUpperCase()}://{px.host}:{px.port}
                        {px.lastCountry ? ` · ${px.lastCountry}` : ''})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {proxyMode === 'custom' && (
              <div className="space-y-3">
                <div>
                  <input
                    value={quickPasteProxy}
                    onChange={(e) => handleQuickParse(e.target.value)}
                    placeholder="快捷智能识别：直接粘贴 host:port:user:pass 或 socks5://user:pass@host:port"
                    className="w-full bg-zinc-900 border border-zinc-700/80 rounded-lg px-3 py-1.5 text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="grid grid-cols-5 gap-2">
                  <select
                    value={customProtocol}
                    onChange={(e) => setCustomProtocol(e.target.value as InlineProxy['protocol'])}
                    className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-2 text-zinc-100"
                  >
                    <option value="socks5">SOCKS5</option>
                    <option value="http">HTTP</option>
                    <option value="https">HTTPS</option>
                  </select>
                  <input
                    value={customHost}
                    onChange={(e) => setCustomHost(e.target.value)}
                    placeholder="主机 IP / 域名"
                    className="col-span-2 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100"
                  />
                  <input
                    value={customPort}
                    onChange={(e) => setCustomPort(e.target.value)}
                    placeholder="端口"
                    className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100"
                  />
                  <button
                    type="button"
                    disabled={checkingProxy}
                    onClick={() => void handleTestCustomProxy()}
                    className="bg-zinc-800 hover:bg-zinc-700 text-indigo-300 font-medium rounded-lg px-2 py-2 cursor-pointer"
                  >
                    {checkingProxy ? '测速中...' : '检测出口 IP'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={customUser}
                    onChange={(e) => setCustomUser(e.target.value)}
                    placeholder="代理账号 (选填)"
                    className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100"
                  />
                  <input
                    type="password"
                    value={customPass}
                    onChange={(e) => setCustomPass(e.target.value)}
                    placeholder="代理密码 (选填)"
                    className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100"
                  />
                </div>

                {proxyCheckRes && (
                  <div
                    className={`p-2.5 rounded-lg border text-xs ${
                      proxyCheckRes.ok
                        ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                        : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
                    }`}
                  >
                    {proxyCheckRes.ok
                      ? `连通正常 (${proxyCheckRes.latencyMs}ms) · 出口 IP: ${proxyCheckRes.exitIp} · 归属地: ${proxyCheckRes.country} · 自动对齐时区: ${proxyCheckRes.timezone} (${proxyCheckRes.lang})`
                      : `代理检测失败: ${proxyCheckRes.error}`}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Fingerprint Config */}
          <div className="p-4 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-200">
                C++ 硬件指纹参数 (一旦登录账号后请勿随意更换种子，保持同机恒定特征)
              </span>
              <button
                type="button"
                onClick={async () => {
                  const nextSeed = await window.matrixApi.regenerateSeed()
                  setSeed(nextSeed)
                }}
                className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] cursor-pointer"
              >
                随机生成新硬件种子
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-zinc-400 mb-1">硬件指纹种子 (--fingerprint)</label>
                <input
                  type="number"
                  value={seed}
                  onChange={(e) => setSeed(Number(e.target.value))}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">Windows 内核版本</label>
                <select
                  value={osVersion}
                  onChange={(e) => setOsVersion(e.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-zinc-100"
                >
                  <option value="10.0.22631">Windows 11 23H2 (10.0.22631)</option>
                  <option value="10.0.22621">Windows 11 22H2 (10.0.22621)</option>
                  <option value="10.0.19045">Windows 10 22H2 (10.0.19045)</option>
                </select>
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">WebRTC 防泄漏策略</label>
                <select
                  value={webrtcPolicy}
                  onChange={(e) => setWebrtcPolicy(e.target.value as 'proxy_only' | 'disabled')}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-zinc-100"
                >
                  <option value="proxy_only">仅允许走代理隧道 (推荐，防真实 IP 泄漏)</option>
                  <option value="disabled">严格禁用非代理 UDP</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={autoMatchIpLocale}
                onChange={(e) => setAutoMatchIpLocale(e.target.checked)}
                className="rounded accent-indigo-500"
              />
              <span className="text-zinc-300">
                启动前自动根据代理出口 IP 所在国家对齐浏览器时区 (--timezone) 与语言 (--lang)
              </span>
            </label>

            {!autoMatchIpLocale && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-zinc-400 mb-1">手动指定 IANA 时区</label>
                  <input
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="America/New_York"
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">手动指定语言标签</label>
                  <input
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    placeholder="en-US"
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-zinc-100"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-zinc-400 mb-1">默认启动打开网址 (默认打开 Google 首页，每行一个)</label>
              <textarea
                rows={2}
                value={startupUrlsText}
                onChange={(e) => setStartupUrlsText(e.target.value)}
                placeholder="https://www.google.com"
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 font-mono text-zinc-200"
              />
            </div>
          </div>

          <div>
            <label className="block text-zinc-400 mb-1">环境备注</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="可选：记录养号进度、绑定邮箱或运营定位"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none"
            />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-zinc-800 flex justify-end gap-2.5 bg-zinc-900">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer"
          >
            取消
          </button>
          <button
            onClick={() => void handleSave()}
            className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
          >
            保存环境配置
          </button>
        </div>
      </div>
    </div>
  )
}
