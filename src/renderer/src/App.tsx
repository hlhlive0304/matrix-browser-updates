import React, { useCallback, useEffect, useState } from 'react'
import {
  Layers,
  Send,
  ListChecks,
  Globe,
  Cpu,
  ShieldCheck,
  AlertTriangle,
  ArrowUpCircle,
  Clapperboard
} from 'lucide-react'
import type {
  AppSettings,
  BrowserProfile,
  KernelInfo,
  PlatformDescriptor,
  ProxyConfig,
  PublishTask,
  UpdateState
} from '@shared/types'
import { ProfilesPage } from './pages/ProfilesPage'
import { DramaHallPage } from './pages/DramaHallPage'
import { PublishPage } from './pages/PublishPage'
import { TasksPage } from './pages/TasksPage'
import { ProxiesPage } from './pages/ProxiesPage'
import { SettingsPage } from './pages/SettingsPage'

export type NavTab = 'profiles' | 'drama_hall' | 'publish' | 'tasks' | 'proxies' | 'settings'

export interface ToastMessage {
  id: number
  type: 'success' | 'error' | 'info'
  text: string
}

export default function App(): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<NavTab>('profiles')
  const [platforms, setPlatforms] = useState<PlatformDescriptor[]>([])
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [proxies, setProxies] = useState<ProxyConfig[]>([])
  const [tasks, setTasks] = useState<PublishTask[]>([])
  const [kernelInfo, setKernelInfo] = useState<KernelInfo | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [updateState, setUpdateState] = useState<UpdateState | null>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now() + Math.random()
    setToasts((prev) => [...prev, { id, type, text }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 4200)
  }, [])

  const reloadProfiles = useCallback(async () => {
    const list = await window.matrixApi.listProfiles()
    setProfiles(list)
  }, [])

  const reloadProxies = useCallback(async () => {
    const list = await window.matrixApi.listProxies()
    setProxies(list)
  }, [])

  const reloadTasks = useCallback(async () => {
    const list = await window.matrixApi.listTasks()
    setTasks(list)
  }, [])

  const reloadKernelAndSettings = useCallback(async () => {
    const [k, s, u] = await Promise.all([
      window.matrixApi.getKernelInfo(),
      window.matrixApi.getSettings(),
      window.matrixApi.getUpdateState()
    ])
    setKernelInfo(k)
    setSettings(s)
    setUpdateState(u)
  }, [])

  useEffect(() => {
    void (async () => {
      const pList = await window.matrixApi.listPlatforms()
      setPlatforms(pList)
      await Promise.all([
        reloadProfiles(),
        reloadProxies(),
        reloadTasks(),
        reloadKernelAndSettings()
      ])
    })()

    const unsubProfiles = window.matrixApi.onProfilesChanged(() => {
      void reloadProfiles()
    })
    const unsubTasks = window.matrixApi.onTasksChanged(() => {
      void reloadTasks()
    })
    const unsubKernel = window.matrixApi.onKernelChanged((info) => {
      setKernelInfo(info)
    })
    const unsubUpdater = window.matrixApi.onUpdaterChanged((st) => {
      setUpdateState(st)
    })

    return () => {
      unsubProfiles()
      unsubTasks()
      unsubKernel()
      unsubUpdater()
    }
  }, [reloadProfiles, reloadProxies, reloadTasks, reloadKernelAndSettings])

  const waitingUserCount = tasks.filter((t) => t.status === 'waiting_user').length
  const runningTasksCount = tasks.filter((t) => t.status === 'running').length
  const activeBrowsersCount = profiles.filter((p) => p.runtimeStatus && p.runtimeStatus !== 'stopped').length

  const navItems: Array<{
    id: NavTab
    label: string
    icon: React.ReactNode
    badge?: number
    badgeHighlight?: 'amber' | 'indigo'
  }> = [
    {
      id: 'profiles',
      label: '环境管理',
      icon: <Layers className="w-4 h-4" />,
      badge: activeBrowsersCount > 0 ? activeBrowsersCount : undefined,
      badgeHighlight: 'indigo'
    },
    {
      id: 'drama_hall',
      label: '选剧全自动发布',
      icon: <Clapperboard className="w-4 h-4 text-emerald-400" />
    },
    {
      id: 'publish',
      label: '手动素材发布台',
      icon: <Send className="w-4 h-4" />
    },
    {
      id: 'tasks',
      label: '任务队列',
      icon: <ListChecks className="w-4 h-4" />,
      badge: waitingUserCount > 0 ? waitingUserCount : runningTasksCount > 0 ? runningTasksCount : undefined,
      badgeHighlight: waitingUserCount > 0 ? 'amber' : 'indigo'
    },
    {
      id: 'proxies',
      label: '代理 IP 池',
      icon: <Globe className="w-4 h-4" />,
      badge: proxies.length > 0 ? proxies.length : undefined
    },
    {
      id: 'settings',
      label: '内核与设置',
      icon: <Cpu className="w-4 h-4" />
    }
  ]

  return (
    <div className="flex h-screen w-screen bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Left Sidebar */}
      <aside className="w-60 flex-shrink-0 border-r border-zinc-800/80 bg-zinc-900/50 flex flex-col justify-between">
        <div>
          <div className="px-5 py-5 border-b border-zinc-800/80 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/20 font-bold text-white text-base">
              M
            </div>
            <div>
              <div className="font-semibold text-sm tracking-wide text-zinc-100 flex items-center gap-1.5">
                MatrixBrowser
                <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-mono text-zinc-400">
                  v{updateState?.currentVersion || '1.0.0'}
                </span>
              </div>
              <div className="text-[11px] text-zinc-400">防关联环境 & 矩阵自动分发</div>
            </div>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-indigo-600/15 text-indigo-300 border border-indigo-500/30'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-2 py-0.5 text-[11px] rounded-full font-semibold ${
                        item.badgeHighlight === 'amber'
                          ? 'bg-amber-500/20 text-amber-300 animate-pulse'
                          : item.badgeHighlight === 'indigo'
                            ? 'bg-indigo-500/20 text-indigo-300'
                            : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </div>

        {/* Bottom Kernel Status Pill */}
        <div className="p-3 border-t border-zinc-800/80">
          <button
            onClick={() => setActiveTab('settings')}
            className="w-full text-left p-3 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 transition cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-medium">
              {kernelInfo?.activeEngine === 'fingerprint-chromium' ? (
                <>
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-emerald-300 truncate">C++ 反指纹内核已激活</span>
                </>
              ) : kernelInfo?.activeEngine === 'custom-binary' ? (
                <>
                  <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span className="text-indigo-300 truncate">自定义指纹内核已激活</span>
                </>
              ) : kernelInfo?.activeEngine === 'system-chrome' ? (
                <>
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-emerald-300 truncate">默认谷歌浏览器已就绪</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span className="text-rose-300 truncate">未配置可用内核</span>
                </>
              )}
            </div>
            <div className="mt-1 text-[11px] text-zinc-500 leading-relaxed">
              {kernelInfo?.activeEngine === 'fingerprint-chromium'
                ? '硬件级 Canvas/WebGL/Audio 种子隔离生效中'
                : kernelInfo?.activeEngine === 'system-chrome'
                  ? '独立数据目录 + 专属代理隧道隔离生效中'
                  : '点击前往内核中心配置浏览器路径'}
            </div>
          </button>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {/* Global GitHub OTA Update Available Banner */}
        {(updateState?.updateAvailable || updateState?.downloading) && (
          <div className="bg-indigo-600/20 border-b border-indigo-500/40 px-6 py-2.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-indigo-200">
              <ArrowUpCircle className="w-4 h-4 text-indigo-400 shrink-0" />
              <span>
                {updateState.downloading
                  ? `${updateState.statusText} (${updateState.percent}%)`
                  : `发现 GitHub 新版本 v${updateState.latestVersion}（当前 v${updateState.currentVersion}），支持免重装一键热更新`}
              </span>
            </div>
            <button
              disabled={updateState.downloading}
              onClick={async () => {
                try {
                  await window.matrixApi.applyUpdate()
                } catch (err) {
                  notify('error', err instanceof Error ? err.message : String(err))
                }
              }}
              className="px-3.5 py-1 rounded-md bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold text-xs transition cursor-pointer shrink-0"
            >
              {updateState.downloading ? '正在升级...' : '立即在线更新并重启'}
            </button>
          </div>
        )}

        {/* Global Waiting Intervention Banner */}
        {waitingUserCount > 0 && activeTab !== 'tasks' && (
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-6 py-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                当前有 <strong>{waitingUserCount}</strong> 个自动发布任务正在等待你在浏览器窗口完成首次登录或确认操作
              </span>
            </div>
            <button
              onClick={() => setActiveTab('tasks')}
              className="px-3 py-1 rounded-md bg-amber-500 text-zinc-950 font-semibold text-xs hover:bg-amber-400 transition cursor-pointer"
            >
              立即前往处理
            </button>
          </div>
        )}

        <div
          className={
            activeTab === 'drama_hall'
              ? 'flex-1 overflow-hidden p-4'
              : 'flex-1 overflow-y-auto p-6'
          }
        >
          {activeTab === 'drama_hall' && (
            <DramaHallPage
              profiles={profiles}
              platforms={platforms}
              onNavigateTasks={() => setActiveTab('tasks')}
              notify={notify}
            />
          )}
          {activeTab === 'profiles' && (
            <ProfilesPage
              profiles={profiles}
              proxies={proxies}
              platforms={platforms}
              kernelInfo={kernelInfo}
              onRefresh={() => {
                void reloadProfiles()
                void reloadProxies()
              }}
              onNavigatePublish={() => setActiveTab('publish')}
              notify={notify}
            />
          )}
          {activeTab === 'publish' && (
            <PublishPage
              profiles={profiles}
              platforms={platforms}
              onTasksCreated={() => {
                void reloadTasks()
                setActiveTab('tasks')
              }}
              notify={notify}
            />
          )}
          {activeTab === 'tasks' && (
            <TasksPage
              tasks={tasks}
              platforms={platforms}
              onRefresh={reloadTasks}
              notify={notify}
            />
          )}
          {activeTab === 'proxies' && (
            <ProxiesPage
              proxies={proxies}
              onRefresh={reloadProxies}
              notify={notify}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsPage
              kernelInfo={kernelInfo}
              settings={settings}
              updateState={updateState}
              onRefresh={reloadKernelAndSettings}
              notify={notify}
            />
          )}
        </div>

        {/* Toast Container */}
        <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-md pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto px-4 py-3 rounded-xl shadow-xl border text-xs font-medium backdrop-blur-md transition-all ${
                t.type === 'error'
                  ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
                  : t.type === 'success'
                    ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                    : 'bg-zinc-900/95 border-zinc-700 text-zinc-200'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
