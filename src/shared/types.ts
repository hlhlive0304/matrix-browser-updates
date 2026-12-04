export type ContentType = 'short_video' | 'long_video' | 'image_text'

export type ProxyProtocol = 'http' | 'https' | 'socks5'

export interface ProxyConfig {
  id: string
  name: string
  protocol: ProxyProtocol
  host: string
  port: number
  username?: string
  password?: string
  lastExitIp?: string
  lastCountry?: string
  lastCountryCode?: string
  lastTimezone?: string
  lastLang?: string
  lastAcceptLang?: string
  lastLatencyMs?: number
  lastCheckedAt?: string
  status: 'untested' | 'ok' | 'failed'
  createdAt: string
}

export interface ProxyCheckResult {
  ok: boolean
  exitIp?: string
  country?: string
  countryCode?: string
  city?: string
  isp?: string
  timezone?: string
  lang?: string
  acceptLang?: string
  latencyMs?: number
  error?: string
}

export interface InlineProxy {
  protocol: ProxyProtocol
  host: string
  port: number
  username?: string
  password?: string
}

export interface FingerprintConfig {
  /** 32-bit deterministic hardware seed passed to --fingerprint=<seed> */
  seed: number
  osPlatform: 'windows'
  osVersion: string
  brand: 'Chrome' | 'Edge'
  brandVersion?: string
  /** Automatically align timezone & language to proxy exit IP */
  autoMatchIpLocale: boolean
  timezone: string
  language: string
  acceptLanguage: string
  /** Browser UI display language override: 'ip' follows proxy country; 'zh' forces Simplified Chinese UI & translator */
  uiLanguageMode?: 'ip' | 'zh'
  webrtcPolicy: 'proxy_only' | 'disabled'
  gpuVendor?: string
  gpuRenderer?: string
  startupUrls: string[]
}

export type RuntimeProfileStatus = 'stopped' | 'running_manual' | 'running_automation'

export interface BrowserProfile {
  id: string
  serialNumber: number
  name: string
  groupName: string
  platform: string
  accountUsername?: string
  notes?: string
  proxyMode: 'none' | 'saved' | 'custom'
  proxyId?: string
  customProxy?: InlineProxy
  fingerprint: FingerprintConfig
  /** Platform-specific account configs, e.g., { fbPageUrl: '...', ytChannelHandle: '@...' } */
  platformExtra: Record<string, string>
  /** Platforms automatically detected as logged-in inside this environment */
  detectedPlatforms: string[]
  /** Account names / handles automatically scraped after login per platform */
  detectedAccounts: Record<string, string>
  lastExitIp?: string
  lastCountry?: string
  lastOpenedAt?: string
  authStatus: 'unknown' | 'logged_in' | 'expired'
  createdAt: string
  updatedAt: string
  /** Hydrated at runtime */
  runtimeStatus?: RuntimeProfileStatus
}

export type CreateProfileInput = {
  name: string
  groupName?: string
  platform?: string
  accountUsername?: string
  notes?: string
  proxyMode?: 'none' | 'saved' | 'custom'
  proxyId?: string
  customProxy?: InlineProxy
  fingerprint?: Partial<FingerprintConfig>
  platformExtra?: Record<string, string>
}

export type UpdateProfileInput = Partial<CreateProfileInput> & {
  id: string
  authStatus?: 'unknown' | 'logged_in' | 'expired'
}

export interface TaskLogEntry {
  time: string
  level: 'info' | 'warn' | 'error' | 'success'
  message: string
}

export type TaskStatus =
  | 'pending'
  | 'scheduled'
  | 'running'
  | 'waiting_user'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface PublishTask {
  id: string
  title: string
  description: string
  tags: string[]
  contentType: ContentType
  mediaPaths: string[]
  coverPath?: string
  platform: string
  profileId: string
  profileName?: string
  visibility: 'public' | 'unlisted' | 'private'
  scheduledAt?: string
  status: TaskStatus
  waitingReason?: string
  publishedUrl?: string
  errorMessage?: string
  logs: TaskLogEntry[]
  createdAt: string
  updatedAt: string
}

export interface CreatePublishTasksBatchInput {
  title: string
  description: string
  tags: string[]
  contentType: ContentType
  mediaPaths: string[]
  coverPath?: string
  visibility: 'public' | 'unlisted' | 'private'
  scheduledAt?: string
  /** Support dispatching to multiple profiles/platforms in one click */
  targets: Array<{
    profileId: string
    platform: string
  }>
}

export interface PlatformExtraField {
  key: string
  label: string
  placeholder?: string
  description?: string
}

export interface PlatformDescriptor {
  id: string
  name: string
  badgeColor: string
  loginUrl: string
  creatorUrl: string
  supportedContentTypes: readonly ContentType[]
  extraAccountFields?: PlatformExtraField[]
}

export interface KernelDownloadState {
  downloading: boolean
  percent: number
  downloadedBytes: number
  totalBytes: number
  statusText: string
  error?: string
}

export interface KernelInfo {
  activeEngine: 'fingerprint-chromium' | 'custom-binary' | 'system-chrome' | 'none'
  activeExecutablePath?: string
  fingerprintChromiumInstalled: boolean
  fingerprintChromiumPath?: string
  fingerprintChromiumVersion?: string
  customBinaryPath?: string
  systemChromePath?: string
  downloadState: KernelDownloadState
}

export interface UpdateState {
  currentVersion: string
  checking: boolean
  downloading: boolean
  updateAvailable: boolean
  latestVersion?: string
  releaseNotes?: string
  percent: number
  statusText: string
  error?: string
}

export interface AppSettings {
  maxConcurrentTasks: number
  preferredKernel: 'auto' | 'fingerprint-chromium' | 'custom' | 'system-chrome'
  customKernelPath: string
  defaultCheckIpBeforeLaunch: boolean
  keepBrowserOpenOnFail: boolean
  autoCheckUpdate: boolean
  updateManifestUrl: string
  /** Cloud drive folder (e.g. Google Drive for Desktop mount); empty = auto-detect */
  cloudDriveDir: string
  dataDir: string
}

export interface CookieItem {
  name: string
  value: string
  domain: string
  path?: string
  expires?: number
  expirationDate?: number
  httpOnly?: boolean
  secure?: boolean
  sameSite?: 'Strict' | 'Lax' | 'None' | string
}

// ==================== Auto Short-Drama Pipeline (haiwai.yd126.com) ====================

export interface PlatformSpreadMaterial {
  platform: 'tiktok' | 'youtube' | 'facebook' | 'instagram'
  dramaLink?: string
  appLink?: string
  promoCode?: string
  promoCopywriting?: string
}

export interface ExtractedDramaInfo {
  taskId: string
  title: string
  chineseTitle?: string
  theaterName?: string
  language?: string
  synopsis?: string
  coverUrl?: string
  externalMaterialUrl?: string
  episodeVideoUrls: Array<{ episode: number; url: string }>
  spreadByPlatform: Partial<Record<'tiktok' | 'youtube' | 'facebook' | 'instagram', PlatformSpreadMaterial>>
  sourcePageUrl: string
}

export interface StartDramaPipelineInput {
  drama: ExtractedDramaInfo
  /** Optional fallback local/cloud folder if the theater only provides external netdisk links */
  localEpisodesDir?: string
  /** Hide original drama title on TikTok to protect search-code attribution (<1000 followers rule) */
  hideTitleOnTikTok: boolean
  /** Max duration in seconds for TikTok & Facebook short cut (default 135s, < 3 mins per SOP) */
  shortCutMaxSeconds: number
  /** Max number of free episodes to merge for YouTube long compilation (default 8) */
  youtubeMergeEpisodes: number
  /** Apply FFmpeg anti-duplication filters (crop 4%, color eq, 1.03x speed, strip metadata) */
  enableDeduplication: boolean
  visibility: 'public' | 'unlisted' | 'private'
  targets: Array<{
    profileId: string
    platform: string
  }>
}

export interface DramaPipelineProgress {
  running: boolean
  stage: 'idle' | 'downloading' | 'editing_short' | 'editing_long' | 'dispatching' | 'done' | 'error'
  percent: number
  message: string
  logs: string[]
  error?: string
  createdTaskIds?: string[]
}
