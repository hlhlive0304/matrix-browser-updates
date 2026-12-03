import React, { useEffect, useState } from 'react'
import {
  Play,
  RotateCcw,
  XCircle,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Clock,
  ExternalLink
} from 'lucide-react'
import type { PlatformDescriptor, PublishTask } from '@shared/types'
import type { ToastMessage } from '../App'

interface TasksPageProps {
  tasks: PublishTask[]
  platforms: PlatformDescriptor[]
  onRefresh: () => Promise<void>
  notify: (type: ToastMessage['type'], text: string) => void
}

const CONTENT_LABELS: Record<PublishTask['contentType'], string> = {
  short_video: '短视频',
  long_video: '横屏长视频',
  image_text: '图文动态'
}

export function TasksPage({
  tasks,
  platforms,
  onRefresh,
  notify
}: TasksPageProps): React.JSX.Element {
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(tasks[0]?.id || null)

  useEffect(() => {
    if (!selectedTaskId && tasks.length > 0) {
      setSelectedTaskId(tasks[0].id)
    } else if (selectedTaskId && !tasks.some((t) => t.id === selectedTaskId)) {
      setSelectedTaskId(tasks[0]?.id || null)
    }
  }, [tasks, selectedTaskId])

  const selectedTask = tasks.find((t) => t.id === selectedTaskId) || null
  const waitingTasks = tasks.filter((t) => t.status === 'waiting_user')

  const handleResume = async (taskId: string): Promise<void> => {
    const ok = await window.matrixApi.resumeTask(taskId)
    if (ok) {
      notify('success', '已通知自动化引擎继续后续发布步骤')
    }
    await onRefresh()
  }

  const handleRetry = async (taskId: string): Promise<void> => {
    await window.matrixApi.retryTask(taskId)
    notify('info', '任务已重新加入执行队列')
    await onRefresh()
  }

  const handleCancel = async (taskId: string): Promise<void> => {
    await window.matrixApi.cancelTask(taskId)
    notify('info', '已取消任务')
    await onRefresh()
  }

  const handleDelete = async (taskId: string): Promise<void> => {
    await window.matrixApi.deleteTask(taskId)
    await onRefresh()
  }

  const renderStatusBadge = (status: PublishTask['status']): React.JSX.Element => {
    switch (status) {
      case 'running':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs bg-indigo-500/20 text-indigo-300 font-medium">
            <Loader2 className="w-3 h-3 animate-spin" />
            正在发布
          </span>
        )
      case 'waiting_user':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs bg-amber-500/20 text-amber-300 font-semibold animate-pulse">
            <AlertTriangle className="w-3 h-3" />
            待人工确认
          </span>
        )
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-emerald-500/15 text-emerald-300 font-medium">
            <CheckCircle2 className="w-3 h-3" />
            已完成
          </span>
        )
      case 'scheduled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-cyan-500/15 text-cyan-300">
            <Clock className="w-3 h-3" />
            定时等待中
          </span>
        )
      case 'pending':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-zinc-800 text-zinc-300">
            排队中
          </span>
        )
      case 'cancelled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-zinc-800 text-zinc-500">
            已取消
          </span>
        )
      case 'failed':
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-rose-500/15 text-rose-300">
            执行失败
          </span>
        )
    }
  }

  return (
    <div className="space-y-5 h-full flex flex-col">
      <div>
        <h1 className="text-xl font-semibold text-zinc-100">自动化发布任务队列</h1>
        <p className="text-xs text-zinc-400 mt-1">
          实时监控多环境并发发布进度与步骤日志；遇到首次未登录或需二次确认时，在打开的窗口点过即可无缝继续
        </p>
      </div>

      {/* Prominent Human-in-the-loop Cards */}
      {waitingTasks.map((wt) => (
        <div
          key={wt.id}
          className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/40 flex items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              环境「{wt.profileName || '未知环境'}」({wt.platform.toUpperCase()}) 正在等待你在弹出的浏览器窗口操作
            </div>
            <div className="text-xs text-amber-100/90 leading-relaxed">{wt.waitingReason}</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void handleResume(wt.id)}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              我已完成，继续执行
            </button>
            <button
              onClick={() => void handleCancel(wt.id)}
              className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs cursor-pointer"
            >
              取消
            </button>
          </div>
        </div>
      ))}

      {/* Master-Detail Split */}
      <div className="grid grid-cols-12 gap-5 flex-1 min-h-0">
        {/* Left Task List (7 cols) */}
        <div className="col-span-7 rounded-2xl bg-zinc-900/50 border border-zinc-800 overflow-y-auto divide-y divide-zinc-800/70">
          {tasks.length === 0 ? (
            <div className="py-20 text-center text-xs text-zinc-500">
              当前队列暂无发布任务，可前往「自动发布台」创建单发或矩阵群发任务
            </div>
          ) : (
            tasks.map((t) => {
              const active = t.id === selectedTaskId
              const platName = platforms.find((p) => p.id === t.platform)?.name || t.platform
              return (
                <div
                  key={t.id}
                  onClick={() => setSelectedTaskId(t.id)}
                  className={`p-4 cursor-pointer transition flex items-center justify-between gap-3 ${
                    active ? 'bg-indigo-600/10' : 'hover:bg-zinc-800/40'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-zinc-800 text-[11px] font-medium text-zinc-200">
                        {platName}
                      </span>
                      <span className="text-[11px] text-indigo-300 bg-indigo-500/10 px-2 py-0.5 rounded">
                        {CONTENT_LABELS[t.contentType]}
                      </span>
                      <span className="text-xs font-semibold text-zinc-100 truncate">
                        {t.title}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 flex items-center gap-3">
                      <span>执行环境: {t.profileName || t.profileId.slice(0, 8)}</span>
                      {t.scheduledAt && t.status === 'scheduled' && (
                        <span className="text-cyan-400">
                          计划时间: {new Date(t.scheduledAt).toLocaleString('zh-CN')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {renderStatusBadge(t.status)}

                    {(t.status === 'failed' || t.status === 'cancelled') && (
                      <button
                        title="重新执行"
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleRetry(t.id)
                        }}
                        className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {(t.status === 'pending' || t.status === 'scheduled') && (
                      <button
                        title="取消排队"
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleCancel(t.id)
                        }}
                        className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-300 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {t.status !== 'running' && t.status !== 'waiting_user' && (
                      <button
                        title="删除记录"
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleDelete(t.id)
                        }}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-zinc-800 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Right Real-time Step Logs (5 cols) */}
        <div className="col-span-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 p-4 flex flex-col min-h-0">
          {!selectedTask ? (
            <div className="m-auto text-xs text-zinc-500">点击左侧任意任务查看实时执行日志</div>
          ) : (
            <>
              <div className="pb-3 border-b border-zinc-800 space-y-1">
                <div className="text-sm font-semibold text-zinc-100 truncate">
                  {selectedTask.title}
                </div>
                <div className="text-[11px] text-zinc-400 font-mono truncate">
                  媒体: {selectedTask.mediaPaths[0] || '-'}
                </div>
                {selectedTask.publishedUrl && (
                  <button
                    onClick={() => void window.matrixApi.openExternal(selectedTask.publishedUrl!)}
                    className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline cursor-pointer"
                  >
                    查看已发布作品链接
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto py-3 space-y-2 font-mono text-[11px]">
                {selectedTask.logs.map((entry, idx) => (
                  <div key={idx} className="leading-relaxed">
                    <span className="text-zinc-500 mr-2">
                      [{new Date(entry.time).toLocaleTimeString('zh-CN', { hour12: false })}]
                    </span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-rose-400'
                          : entry.level === 'warn'
                            ? 'text-amber-300'
                            : entry.level === 'success'
                              ? 'text-emerald-400'
                              : 'text-zinc-300'
                      }
                    >
                      {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
