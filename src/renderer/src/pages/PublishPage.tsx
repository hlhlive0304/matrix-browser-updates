import React, { useMemo, useState } from 'react'
import {
  Smartphone,
  Film,
  Image as ImageIcon,
  Upload,
  X,
  Send,
  Calendar,
  CheckSquare,
  Square,
  Link2,
  Cloud,
  FolderOpen
} from 'lucide-react'
import type {
  BrowserProfile,
  ContentType,
  PlatformDescriptor
} from '@shared/types'
import type { ToastMessage } from '../App'

interface PublishPageProps {
  profiles: BrowserProfile[]
  platforms: PlatformDescriptor[]
  onTasksCreated: () => void
  notify: (type: ToastMessage['type'], text: string) => void
}

export function PublishPage({
  profiles,
  platforms,
  onTasksCreated,
  notify
}: PublishPageProps): React.JSX.Element {
  const [contentType, setContentType] = useState<ContentType>('short_video')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [tagInput, setTagInput] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [mediaPaths, setMediaPaths] = useState<string[]>([])
  const [coverPath, setCoverPath] = useState<string>('')
  const [visibility, setVisibility] = useState<'public' | 'unlisted' | 'private'>('public')
  const [isScheduled, setIsScheduled] = useState(false)
  const [scheduledAt, setScheduledAt] = useState('')

  // Selected target profile IDs + target platform per profile
  // selection key = "<profileId>|<platformId>" so that ONE environment can publish to several platforms
  const [selectedTargets, setSelectedTargets] = useState<Set<string>>(new Set())
  const [platformFilter, setPlatformFilter] = useState<string>('all')
  const [submitting, setSubmitting] = useState(false)

  // Short-drama CPS promo link / code quick template (persisted in localStorage)
  const [dramaLink, setDramaLink] = useState<string>(
    () => localStorage.getItem('mx_drama_link') || ''
  )
  const [dramaAppName, setDramaAppName] = useState<string>(
    () => localStorage.getItem('mx_drama_app') || 'GoodShort'
  )
  const [dramaCode, setDramaCode] = useState<string>(
    () => localStorage.getItem('mx_drama_code') || ''
  )

  const applyDramaTemplate = (kind: 'watch_link' | 'next_part' | 'search_code'): void => {
    localStorage.setItem('mx_drama_link', dramaLink.trim())
    localStorage.setItem('mx_drama_app', dramaAppName.trim())
    localStorage.setItem('mx_drama_code', dramaCode.trim())

    let block = ''
    if (kind === 'watch_link') {
      if (!dramaLink.trim()) {
        notify('error', '请先在下方填入这部剧的 APP 推广链接')
        return
      }
      block = `Watch drama here 👇\n${dramaLink.trim()}`
    } else if (kind === 'next_part') {
      if (!dramaLink.trim()) {
        notify('error', '请先在下方填入这部剧的 APP 推广链接')
        return
      }
      block = `Next part is here!! More good episodes!! Please click the link 👇\n${dramaLink.trim()}`
    } else {
      if (!dramaCode.trim()) {
        notify('error', '请先填入推广口令数字编码')
        return
      }
      block = `Resume the story here. Install the "${dramaAppName.trim() || 'GoodShort'}" app, search for "${dramaCode.trim()}", and enjoy the whole show!`
    }

    setDescription((prev) => (prev.trim() ? `${prev.trim()}\n\n${block}` : block))
    setTags((prev) => Array.from(new Set([...prev, 'shortdrama', 'drama', 'cdrama', 'tvseries'])))
    notify('success', '已自动填入短剧推广引流话术与热门短剧标签')
  }

  const eligiblePlatforms = useMemo(() => {
    return platforms.filter((p) => p.supportedContentTypes.includes(contentType))
  }, [platforms, contentType])

  const visibleProfiles = useMemo(() => {
    return profiles.filter((p) => {
      if (platformFilter === 'all') return true
      return (
        p.platform === platformFilter ||
        p.platform === 'multi' ||
        (p.detectedPlatforms || []).includes(platformFilter)
      )
    })
  }, [profiles, platformFilter])

  /** Platforms this environment should publish to by default: auto-detected logged-in ones */
  const defaultPlatformsFor = (profile: BrowserProfile): string[] => {
    const eligibleIds = eligiblePlatforms.map((pl) => pl.id)
    const detected = (profile.detectedPlatforms || []).filter((id) => eligibleIds.includes(id))
    if (detected.length > 0) return detected
    if (eligibleIds.includes(profile.platform)) return [profile.platform]
    return eligibleIds.slice(0, 1)
  }

  const targetKey = (pid: string, plat: string): string => `58900|`
  const selectedProfileCount = useMemo(
    () => new Set(Array.from(selectedTargets).map((k) => k.split('|')[0])).size,
    [selectedTargets]
  )

  const handlePickMedia = async (fromCloud = false): Promise<void> => {
    const kind = contentType === 'image_text' ? 'images' : 'video'
    const files = await window.matrixApi.pickFiles({
      title: fromCloud
        ? '从云盘选择素材'
        : contentType === 'image_text'
          ? '选择一张或多张发布图片'
          : '选择要发布的视频文件',
      mediaKind: kind,
      useCloudDir: fromCloud
    })
    if (files.length > 0) {
      setMediaPaths(contentType === 'image_text' ? [...mediaPaths, ...files] : [files[0]])
      if (!title.trim()) {
        const base = files[0].split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || ''
        if (base) setTitle(base)
      }
    }
  }

  const handleCloudImageFolder = async (): Promise<void> => {
    const files = await window.matrixApi.cloudPickImageFolder()
    if (files.length === 0) {
      notify('info', '所选文件夹内没有 jpg / png / webp 图片')
      return
    }
    setMediaPaths((prev) => [...prev, ...files])
    notify('success', `已从云盘文件夹导入 ${files.length} 张图片`)
  }

  const handlePickCover = async (): Promise<void> => {
    const files = await window.matrixApi.pickFiles({
      title: '选择自定义视频封面图',
      mediaKind: 'images'
    })
    if (files.length > 0) {
      setCoverPath(files[0])
    }
  }

  const addTagFromInput = (): void => {
    const parts = tagInput
      .split(/[,，\s]+/)
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter(Boolean)
    if (parts.length > 0) {
      setTags((prev) => Array.from(new Set([...prev, ...parts])))
      setTagInput('')
    }
  }

  /** Click an environment row: select its detected platforms, or clear it if anything is already selected */
  const toggleProfile = (profile: BrowserProfile): void => {
    setSelectedTargets((prev) => {
      const next = new Set(prev)
      const mine = Array.from(next).filter((k) => k.startsWith(profile.id + '|'))
      if (mine.length > 0) {
        mine.forEach((k) => next.delete(k))
      } else {
        defaultPlatformsFor(profile).forEach((pl) => next.add(targetKey(profile.id, pl)))
      }
      return next
    })
  }

  const togglePlatform = (profile: BrowserProfile, platformId: string): void => {
    setSelectedTargets((prev) => {
      const next = new Set(prev)
      const key = targetKey(profile.id, platformId)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const handleDispatch = async (): Promise<void> => {
    if (mediaPaths.length === 0) {
      notify('error', '请先选择要上传的本地视频或图片文件')
      return
    }
    if (!title.trim() && !description.trim()) {
      notify('error', '请至少填写作品标题或正文描述')
      return
    }
    if (selectedTargets.size === 0) {
      notify('error', '请在右侧勾选至少一个要执行发布的账号环境')
      return
    }
    if (isScheduled && !scheduledAt) {
      notify('error', '开启定时发布后请选择具体的计划执行时间')
      return
    }

    const targets = Array.from(selectedTargets).map((k) => {
      const [profileId, platform] = k.split('|')
      return { profileId, platform }
    })

    setSubmitting(true)
    try {
      const created = await window.matrixApi.createTasksBatch({
        title: title.trim() || description.trim().slice(0, 60),
        description: description.trim(),
        tags,
        contentType,
        mediaPaths,
        coverPath: coverPath || undefined,
        visibility,
        scheduledAt: isScheduled ? new Date(scheduledAt).toISOString() : undefined,
        targets
      })
      notify('success', `成功创建 ${created.length} 个自动发布任务（${selectedProfileCount} 个环境），引擎已开始调度`)
      onTasksCreated()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const contentTypeCards: Array<{
    id: ContentType
    title: string
    subtitle: string
    icon: React.ReactNode
  }> = [
    {
      id: 'short_video',
      title: '竖屏短视频',
      subtitle: 'YouTube Shorts · TikTok 视频 · Facebook Reels',
      icon: <Smartphone className="w-5 h-5 text-indigo-400" />
    },
    {
      id: 'long_video',
      title: '横屏长视频',
      subtitle: 'YouTube 常规长视频 · TikTok 长视频 · Facebook 视频',
      icon: <Film className="w-5 h-5 text-emerald-400" />
    },
    {
      id: 'image_text',
      title: '多图与图文动态',
      subtitle: 'Facebook 个人/主页动态 · TikTok 图文 · YouTube 社区帖子',
      icon: <ImageIcon className="w-5 h-5 text-amber-400" />
    }
  ]

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-zinc-100">多平台内容自动发布台</h1>
        <p className="text-xs text-zinc-400 mt-1">
          统一编排作品素材，支持一键向多个独立防关联环境派发发布任务；自动复用环境持久化登录态，遇新账号未登录会自动暂停等待你登录一次
        </p>
      </div>

      {/* Step 1: Content Type Selector */}
      <div className="grid grid-cols-3 gap-4">
        {contentTypeCards.map((card) => {
          const active = contentType === card.id
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                setContentType(card.id)
                setMediaPaths([])
              }}
              className={`p-4 rounded-xl border text-left transition cursor-pointer ${
                active
                  ? 'bg-indigo-600/15 border-indigo-500 shadow-lg shadow-indigo-500/10'
                  : 'bg-zinc-900/60 border-zinc-800 hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {card.icon}
                <span className="font-semibold text-sm text-zinc-100">{card.title}</span>
              </div>
              <div className="text-[11px] text-zinc-400 mt-1.5">{card.subtitle}</div>
            </button>
          )
        })}
      </div>

      {/* Main Two-Column Composer */}
      <div className="grid grid-cols-12 gap-5">
        {/* Left: Media & Copywriting (7 cols) */}
        <div className="col-span-7 rounded-2xl bg-zinc-900/50 border border-zinc-800 p-5 space-y-4 text-xs">
          {/* Media Picker */}
          <div>
            <label className="block text-zinc-300 font-medium mb-2">
              1. 选择本地{contentType === 'image_text' ? '图片素材 (支持多选)' : '视频文件'} *
            </label>
            <div
              onClick={() => void handlePickMedia(false)}
              className="border-2 border-dashed border-zinc-700 hover:border-indigo-500 rounded-xl p-5 text-center cursor-pointer transition bg-zinc-950/50"
            >
              <Upload className="w-6 h-6 text-zinc-400 mx-auto mb-1.5" />
              <div className="text-zinc-200 font-medium">
                点击选择本地{contentType === 'image_text' ? '图片 (.jpg / .png / .webp)' : '视频 (.mp4 / .mov / .webm)'}
              </div>
            </div>

            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void handlePickMedia(true)}
                className="flex-1 px-3 py-2 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <Cloud className="w-3.5 h-3.5" />
                从云盘选择{contentType === 'image_text' ? '图片' : '视频'}（Google Drive 等）
              </button>
              {contentType === 'image_text' && (
                <button
                  type="button"
                  onClick={() => void handleCloudImageFolder()}
                  className="px-3 py-2 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 cursor-pointer inline-flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  导入整个文件夹的图片
                </button>
              )}
            </div>

            {mediaPaths.length > 0 && (
              <div className="mt-2.5 space-y-1.5">
                {mediaPaths.map((mp, idx) => (
                  <div
                    key={mp + idx}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-[11px] text-zinc-300"
                  >
                    <span className="truncate">{mp}</span>
                    <button
                      type="button"
                      onClick={() => setMediaPaths((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-zinc-500 hover:text-rose-400 ml-2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {contentType === 'long_video' && (
            <div>
              <label className="block text-zinc-400 mb-1.5">自定义视频缩略图封面 (选填，YouTube 长视频生效)</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePickCover()}
                  className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                >
                  选择封面图片
                </button>
                {coverPath && (
                  <span className="text-[11px] font-mono text-zinc-400 truncate flex-1">
                    {coverPath}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Title & Caption */}
          <div>
            <label className="block text-zinc-300 font-medium mb-1.5">2. 作品标题 *</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="输入吸引点击的视频标题或帖子首行主题..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3.5 py-2.5 text-zinc-100 outline-none focus:border-indigo-500"
            />
          </div>

          {/* Short-Drama Promo Link / Code Quick Generator */}
          <div className="p-3.5 rounded-xl bg-indigo-950/25 border border-indigo-500/25 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-indigo-300 font-semibold flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                短剧推广挂链 / 口令快捷模板 (自动记忆当前推广剧链接)
              </span>
            </div>
            <input
              value={dramaLink}
              onChange={(e) => {
                setDramaLink(e.target.value)
                localStorage.setItem('mx_drama_link', e.target.value.trim())
              }}
              placeholder="粘贴短剧 APP 推广链接，如: https://abroad.yd126.com/ab_short/goodshort/8LQ2UPvj3i"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 font-mono text-[11px] text-zinc-200 outline-none focus:border-indigo-500"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={dramaAppName}
                onChange={(e) => setDramaAppName(e.target.value)}
                placeholder="口令推广 APP 名 (如 GoodShort / ShotShort)"
                className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-[11px] text-zinc-200 outline-none"
              />
              <input
                value={dramaCode}
                onChange={(e) => setDramaCode(e.target.value)}
                placeholder="推广口令号 (选填，如 443541)"
                className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 font-mono text-[11px] text-zinc-200 outline-none"
              />
            </div>
            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => applyDramaTemplate('watch_link')}
                className="px-2.5 py-1 rounded-md bg-indigo-600/30 hover:bg-indigo-600/50 border border-indigo-500/40 text-indigo-200 text-[11px] font-medium cursor-pointer"
              >
                + 插入「Watch drama here 👇 + 链接」
              </button>
              <button
                type="button"
                onClick={() => applyDramaTemplate('next_part')}
                className="px-2.5 py-1 rounded-md bg-indigo-600/20 hover:bg-indigo-600/40 border border-indigo-500/30 text-indigo-200 text-[11px] cursor-pointer"
              >
                + 插入「Next part 催更话术 + 链接」
              </button>
              <button
                type="button"
                onClick={() => applyDramaTemplate('search_code')}
                className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] cursor-pointer"
              >
                + 插入「口令推广文案 (不露剧名)」
              </button>
            </div>
          </div>

          <div>
            <label className="block text-zinc-300 font-medium mb-1.5">3. 正文描述 / 视频文案</label>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="输入视频详情说明或社区动态正文（自动化引擎将以拟人化节奏逐字输入）..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3.5 py-2.5 text-zinc-100 outline-none focus:border-indigo-500"
            />
          </div>

          {/* Hashtags */}
          <div>
            <label className="block text-zinc-300 font-medium mb-1.5">
              4. 话题标签 (#Hashtags，按回车添加)
            </label>
            <div className="flex gap-2">
              <input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addTagFromInput()
                  }
                }}
                placeholder="例如: fyp, shorts, techreview"
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={addTagFromInput}
                className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                添加标签
              </button>
            </div>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[11px]"
                  >
                    #{t}
                    <button
                      type="button"
                      onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                      className="hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Visibility & Schedule */}
          <div className="grid grid-cols-2 gap-4 pt-1">
            <div>
              <label className="block text-zinc-400 mb-1.5">公开权限</label>
              <select
                value={visibility}
                onChange={(e) =>
                  setVisibility(e.target.value as 'public' | 'unlisted' | 'private')
                }
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 outline-none"
              >
                <option value="public">公开 (Public)</option>
                <option value="unlisted">不公开列出 (Unlisted)</option>
                <option value="private">私密仅自己可见 (Private)</option>
              </select>
            </div>
            <div>
              <label className="flex items-center gap-2 text-zinc-400 mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isScheduled}
                  onChange={(e) => setIsScheduled(e.target.checked)}
                  className="accent-indigo-500"
                />
                <Calendar className="w-3.5 h-3.5" />
                启用本地定时自动启动发布
              </label>
              {isScheduled ? (
                <input
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-zinc-100 outline-none"
                />
              ) : (
                <div className="py-2 text-zinc-500">提交后立即进入并发队列执行</div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Target Profiles Multi-Select (5 cols) */}
        <div className="col-span-5 rounded-2xl bg-zinc-900/50 border border-zinc-800 p-5 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">
                5. 勾选发布环境与平台 ({selectedProfileCount} 个环境 / {selectedTargets.size} 个任务)
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedTargets(
                      new Set(
                        visibleProfiles.flatMap((p) =>
                          defaultPlatformsFor(p).map((pl) => targetKey(p.id, pl))
                        )
                      )
                    )
                  }
                  className="text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  全选当前
                </button>
                <span className="text-zinc-700">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedTargets(new Set())}
                  className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  清空
                </button>
              </div>
            </div>

            <div className="flex gap-1.5 flex-wrap">
              {['all', ...eligiblePlatforms.map((p) => p.id)].map((pid) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setPlatformFilter(pid)}
                  className={`px-2.5 py-1 rounded-md text-[11px] cursor-pointer ${
                    platformFilter === pid
                      ? 'bg-indigo-600 text-white'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {pid === 'all'
                    ? '全部环境'
                    : eligiblePlatforms.find((x) => x.id === pid)?.name || pid}
                </button>
              ))}
            </div>

            <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
              {visibleProfiles.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500">
                  没有匹配的环境，请先在「环境管理」中新建环境
                </div>
              ) : (
                visibleProfiles.map((prof) => {
                  const checked = Array.from(selectedTargets).some((k) =>
                    k.startsWith(prof.id + '|')
                  )
                  const detected = prof.detectedPlatforms || []
                  return (
                    <div
                      key={prof.id}
                      onClick={() => toggleProfile(prof)}
                      className={`p-3 rounded-xl border flex flex-col gap-2 cursor-pointer transition ${
                        checked
                          ? 'bg-indigo-600/15 border-indigo-500/50'
                          : 'bg-zinc-950/60 border-zinc-800 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-indigo-400 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-zinc-600 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-zinc-100 truncate">
                            #{prof.serialNumber} {prof.name}
                          </div>
                          <div className="text-[11px] text-zinc-500 truncate">
                            {prof.accountUsername || prof.groupName}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap pl-6">
                        {eligiblePlatforms.map((pl) => {
                          const on = selectedTargets.has(targetKey(prof.id, pl.id))
                          const isDetected = detected.includes(pl.id)
                          return (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                togglePlatform(prof, pl.id)
                              }}
                              title={isDetected ? '已在该环境检测到登录' : '尚未检测到登录，发布时若未登录会暂停等你'}
                              className={`px-2 py-0.5 rounded-md text-[11px] border cursor-pointer inline-flex items-center gap-1 ${
                                on
                                  ? 'bg-indigo-600 border-indigo-500 text-white'
                                  : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isDetected ? 'bg-emerald-400' : 'bg-zinc-600'
                                }`}
                              />
                              {pl.name}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-zinc-800 mt-4">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleDispatch()}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/25 transition cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {submitting
                ? '正在派发发布队列...'
                : isScheduled
                  ? `创建定时发布任务 (${selectedTargets.size} 个任务)`
                  : `立即启动自动发布 (${selectedTargets.size} 个任务)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
