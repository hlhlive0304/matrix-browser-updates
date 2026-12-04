import type { LocalDatabase } from '../db'
import type { BrowserLauncher } from '../browser/launcher'
import type { PlatformRegistry } from './adapters/base'
import type { TaskLogEntry } from '@shared/types'

interface InterventionGate {
  resume: () => void
  cancel: (reason?: string) => void
}

export class TaskRunner {
  private timer: NodeJS.Timeout | null = null
  private activeTaskIds = new Set<string>()
  private busyProfileIds = new Set<string>()
  private interventionGates = new Map<string, InterventionGate>()
  private onTasksChanged?: () => void

  constructor(
    private readonly db: LocalDatabase,
    private readonly launcher: BrowserLauncher,
    private readonly registry: PlatformRegistry,
    onTasksChanged?: () => void
  ) {
    this.onTasksChanged = onTasksChanged
  }

  start(): void {
    if (this.timer) return
    // Recover any tasks left in 'running' or 'waiting_user' from an abrupt previous exit
    for (const t of this.db.listTasks()) {
      if (t.status === 'running' || t.status === 'waiting_user') {
        this.db.updateTaskStatus(t.id, {
          status: 'failed',
          waitingReason: null,
          errorMessage: '上次客户端关闭导致执行中断，可点击重试重新发布',
          appendLog: { level: 'warn', message: '检测到应用重启，已重置未完成状态' }
        })
      }
    }

    this.timer = setInterval(() => {
      void this.tick()
    }, 2500)
    void this.tick()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    for (const [, gate] of this.interventionGates) {
      gate.cancel('应用正在退出')
    }
    this.interventionGates.clear()
  }

  triggerImmediateTick(): void {
    void this.tick()
  }

  resumeWaitingTask(taskId: string): boolean {
    const gate = this.interventionGates.get(taskId)
    if (!gate) return false
    this.interventionGates.delete(taskId)
    gate.resume()
    return true
  }

  cancelTask(taskId: string): void {
    const gate = this.interventionGates.get(taskId)
    if (gate) {
      this.interventionGates.delete(taskId)
      gate.cancel('用户手动取消了任务')
      return
    }

    const task = this.db.getTask(taskId)
    if (!task) return
    if (task.status === 'pending' || task.status === 'scheduled') {
      this.db.updateTaskStatus(taskId, {
        status: 'cancelled',
        appendLog: { level: 'warn', message: '任务已被用户取消' }
      })
      this.onTasksChanged?.()
    }
  }

  retryTask(taskId: string): void {
    const task = this.db.getTask(taskId)
    if (!task) return
    if (this.activeTaskIds.has(taskId)) return
    this.db.updateTaskStatus(taskId, {
      status: 'pending',
      waitingReason: null,
      errorMessage: null,
      appendLog: { level: 'info', message: '用户触发重新执行，已重新加入队列' }
    })
    this.onTasksChanged?.()
    void this.tick()
  }

  private async tick(): Promise<void> {
    const settings = this.db.getSettings()
    const maxConcurrency = Math.max(1, settings.maxConcurrentTasks || 2)
    const now = Date.now()

    const allTasks = this.db.listTasks()

    // Promote due scheduled tasks -> pending
    for (const t of allTasks) {
      if (t.status === 'scheduled' && t.scheduledAt) {
        const dueTime = new Date(t.scheduledAt).getTime()
        if (dueTime <= now) {
          this.db.updateTaskStatus(t.id, {
            status: 'pending',
            appendLog: { level: 'info', message: '到达预定发布时间，转入执行队列' }
          })
          this.onTasksChanged?.()
        }
      }
    }

    if (this.activeTaskIds.size >= maxConcurrency) return

    // Pick oldest pending tasks first (FIFO) whose profile isn't currently busy
    const pendingTasks = this.db
      .listTasks()
      .filter((t) => t.status === 'pending')
      .reverse()

    for (const candidate of pendingTasks) {
      if (this.activeTaskIds.size >= maxConcurrency) break
      if (this.activeTaskIds.has(candidate.id)) continue
      if (this.busyProfileIds.has(candidate.profileId)) continue
      if (this.launcher.getRuntimeStatus(candidate.profileId) !== 'stopped') continue

      void this.executeTask(candidate.id, candidate.profileId)
    }
  }

  private async executeTask(taskId: string, profileId: string): Promise<void> {
    this.activeTaskIds.add(taskId)
    this.busyProfileIds.add(profileId)

    const log = (level: TaskLogEntry['level'], message: string): void => {
      this.db.updateTaskStatus(taskId, { appendLog: { level, message } })
      this.onTasksChanged?.()
    }

    this.db.updateTaskStatus(taskId, {
      status: 'running',
      waitingReason: null,
      errorMessage: null,
      appendLog: { level: 'info', message: '正在拉起独立防关联环境与代理隧道...' }
    })
    this.onTasksChanged?.()

    let releaseBrowser: ((keepOpen?: boolean) => Promise<void>) | null = null
    let failed = false

    try {
      const task = this.db.getTask(taskId)
      if (!task) return

      const adapter = this.registry.get(task.platform)
      if (!adapter) {
        throw new Error(`未注册平台适配器: ${task.platform}`)
      }

      const { context, profile, release } = await this.launcher.acquireAutomationContext(profileId)
      releaseBrowser = release

      const pages = context.pages()
      const page = pages.length > 0 ? pages[0] : await context.newPage()
      await page.bringToFront().catch(() => {})

      const waitForUserIntervention = (reason: string): Promise<void> => {
        this.db.updateTaskStatus(taskId, {
          status: 'waiting_user',
          waitingReason: reason,
          appendLog: { level: 'warn', message: `暂停等待人工操作: ${reason}` }
        })
        this.onTasksChanged?.()

        return new Promise<void>((resolve, reject) => {
          this.interventionGates.set(taskId, {
            resume: () => {
              this.db.updateTaskStatus(taskId, {
                status: 'running',
                waitingReason: null,
                appendLog: { level: 'info', message: '人工确认完成，恢复自动化发布流程...' }
              })
              this.onTasksChanged?.()
              resolve()
            },
            cancel: (cancelMsg) => {
              reject(new Error(cancelMsg || '任务已取消'))
            }
          })
        })
      }

      const refreshedTask = this.db.getTask(taskId)!
      const result = await adapter.publish({
        context,
        page,
        profile,
        task: refreshedTask,
        log,
        waitForUserIntervention
      })

      if (
        refreshedTask.platform === 'youtube' ||
        refreshedTask.platform === 'tiktok' ||
        refreshedTask.platform === 'facebook'
      ) {
        this.db.recordDetectedPlatformAuth(profileId, refreshedTask.platform, '已登录')
      } else {
        this.db.updateProfile({ id: profileId, authStatus: 'logged_in' })
      }
      this.db.updateTaskStatus(taskId, {
        status: 'completed',
        waitingReason: null,
        publishedUrl: result.publishedUrl || null,
        appendLog: {
          level: 'success',
          message: result.publishedUrl
            ? `发布成功！作品链接: ${result.publishedUrl}`
            : '发布任务已完成，会话状态已自动保存至独立环境目录'
        }
      })
      this.onTasksChanged?.()
    } catch (err) {
      failed = true
      const msg = err instanceof Error ? err.message : String(err)
      const isCancelled = msg.includes('取消')
      this.db.updateTaskStatus(taskId, {
        status: isCancelled ? 'cancelled' : 'failed',
        waitingReason: null,
        errorMessage: msg,
        appendLog: { level: isCancelled ? 'warn' : 'error', message: msg }
      })
      this.onTasksChanged?.()
    } finally {
      this.interventionGates.delete(taskId)
      if (releaseBrowser) {
        const keepOpen = failed && this.db.getSettings().keepBrowserOpenOnFail
        await releaseBrowser(keepOpen)
      }
      this.activeTaskIds.delete(taskId)
      this.busyProfileIds.delete(profileId)
      void this.tick()
    }
  }
}
