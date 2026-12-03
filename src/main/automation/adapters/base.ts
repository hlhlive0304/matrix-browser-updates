import type { BrowserContext, Page } from 'patchright'
import type {
  BrowserProfile,
  PlatformDescriptor,
  PublishTask,
  TaskLogEntry
} from '@shared/types'

export interface AdapterExecutionContext {
  context: BrowserContext
  page: Page
  profile: BrowserProfile
  task: PublishTask
  log: (level: TaskLogEntry['level'], message: string) => void
  /**
   * Pause automation safely and prompt the user in the desktop UI to complete manual login,
   * 2FA/verification, or final confirmation inside the open browser window before resuming.
   */
  waitForUserIntervention: (reason: string) => Promise<void>
}

export interface PublishResult {
  publishedUrl?: string
}

export interface IPlatformAdapter {
  readonly descriptor: PlatformDescriptor
  publish(ctx: AdapterExecutionContext): Promise<PublishResult>
}

export class PlatformRegistry {
  private adapters = new Map<string, IPlatformAdapter>()

  register(adapter: IPlatformAdapter): void {
    this.adapters.set(adapter.descriptor.id, adapter)
  }

  get(platformId: string): IPlatformAdapter | undefined {
    return this.adapters.get(platformId)
  }

  listDescriptors(): PlatformDescriptor[] {
    return Array.from(this.adapters.values()).map((a) => a.descriptor)
  }
}
