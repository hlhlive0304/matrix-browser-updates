import { execFile } from 'child_process'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync
} from 'fs'
import http from 'http'
import https from 'https'
import { join } from 'path'
import { promisify } from 'util'
import type {
  DramaPipelineProgress,
  ExtractedDramaInfo,
  PlatformSpreadMaterial,
  StartDramaPipelineInput
} from '@shared/types'
import type { LocalDatabase } from '../db'
import type { TaskRunner } from '../automation/task-runner'

const execFileAsync = promisify(execFile)
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|ts)$/i

function listVideosRecursively(dir: string, maxDepth = 3): string[] {
  if (!existsSync(dir) || maxDepth < 0) return []
  const results: string[] = []
  try {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      try {
        const st = statSync(full)
        if (st.isDirectory()) {
          results.push(...listVideosRecursively(full, maxDepth - 1))
        } else if (st.isFile() && VIDEO_EXT_RE.test(entry)) {
          results.push(full)
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return results.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

async function resolveFfmpegPath(): Promise<string> {
  try {
    const mod = await import('ffmpeg-static')
    const p = (mod.default || (mod as unknown as string)) as string
    if (p && typeof p === 'string' && existsSync(p)) {
      return p
    }
  } catch {
    // fallback
  }
  return 'ffmpeg'
}

export class DramaPipelineEngine {
  private progress: DramaPipelineProgress = {
    running: false,
    stage: 'idle',
    percent: 0,
    message: '就绪',
    logs: []
  }

  constructor(
    private readonly db: LocalDatabase,
    private readonly taskRunner: TaskRunner,
    private readonly onProgress?: (p: DramaPipelineProgress) => void,
    private readonly onTasksCreated?: () => void
  ) {}

  getProgress(): DramaPipelineProgress {
    return { ...this.progress, logs: [...this.progress.logs] }
  }

  private emit(patch: Partial<DramaPipelineProgress>, logLine?: string): void {
    const nextLogs = logLine ? [...this.progress.logs, logLine] : this.progress.logs
    this.progress = {
      ...this.progress,
      ...patch,
      logs: nextLogs
    }
    this.onProgress?.(this.getProgress())
  }

  async runPipeline(input: StartDramaPipelineInput): Promise<string[]> {
    if (this.progress.running) {
      throw new Error('当前已有一个全自动选剧剪辑任务正在运行，请等待其完成后再提交')
    }

    const { drama, targets } = input
    if (targets.length === 0) {
      throw new Error('请至少勾选一个要发布的目标账号环境')
    }

    const workDir = join(
      this.db.dataDir,
      'drama-workspace',
      `${drama.taskId}-${Date.now()}`
    )
    const rawDir = join(workDir, 'raw')
    const outDir = join(workDir, 'output')
    mkdirSync(rawDir, { recursive: true })
    mkdirSync(outDir, { recursive: true })

    this.progress = {
      running: true,
      stage: 'downloading',
      percent: 3,
      message: `开始处理剧目《${drama.title}》...`,
      logs: [`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] 启动全自动短剧流水线：${drama.title}`]
    }
    this.onProgress?.(this.getProgress())

    try {
      const ffmpegExe = await resolveFfmpegPath()
      const needsShortVideo = targets.some((t) => t.platform !== 'youtube')
      const needsLongVideo = targets.some((t) => t.platform === 'youtube')

      // ==================== Step 1: Acquire Source Episodes ====================
      const maxNeededEpisodes = needsLongVideo
        ? Math.max(2, input.youtubeMergeEpisodes || 8)
        : 3

      let episodeFiles: string[] = []

      if (input.localEpisodesDir && existsSync(input.localEpisodesDir)) {
        this.emit(
          { stage: 'downloading', percent: 12, message: '正在读取所选本地/云盘剧集目录...' },
          `读取本地素材文件夹: ${input.localEpisodesDir}`
        )
        episodeFiles = listVideosRecursively(input.localEpisodesDir).slice(0, maxNeededEpisodes)
      } else if (drama.episodeVideoUrls.length > 0) {
        const toDownload = drama.episodeVideoUrls.slice(0, maxNeededEpisodes)
        for (let i = 0; i < toDownload.length; i++) {
          const ep = toDownload[i]
          const destFile = join(rawDir, `ep_${String(ep.episode).padStart(3, '0')}.mp4`)
          const pct = 5 + Math.round(((i + 1) / toDownload.length) * 35)
          this.emit(
            {
              stage: 'downloading',
              percent: pct,
              message: `正在高速下载原片第 ${ep.episode} 集 (${i + 1}/${toDownload.length})...`
            },
            `下载第 ${ep.episode} 集原片...`
          )

          if (/\.m3u8(\?|$)/i.test(ep.url)) {
            await execFileAsync(
              ffmpegExe,
              [
                '-y',
                '-headers',
                'Referer: https://haiwai.yd126.com/\r\n',
                '-i',
                ep.url,
                '-c',
                'copy',
                destFile
              ],
              { timeout: 5 * 60 * 1000, windowsHide: true }
            )
          } else {
            await this.downloadFileWithReferer(ep.url, destFile)
          }
          episodeFiles.push(destFile)
        }
      } else if (drama.externalMaterialUrl && /\.zip(\?|$)/i.test(drama.externalMaterialUrl)) {
        const zipPath = join(rawDir, 'drama_bundle.zip')
        this.emit(
          { stage: 'downloading', percent: 18, message: '正在下载剧方 .zip 原片资源包...' },
          `检测到直链压缩包素材，开始下载: ${drama.externalMaterialUrl}`
        )
        await this.downloadFileWithReferer(drama.externalMaterialUrl, zipPath)
        const extractDir = join(rawDir, 'extracted')
        mkdirSync(extractDir, { recursive: true })
        this.emit({ percent: 35, message: '正在解压剧集视频文件...' }, '解压剧方资源包...')
        await execFileAsync('tar.exe', ['-xf', zipPath, '-C', extractDir], {
          timeout: 3 * 60 * 1000,
          windowsHide: true
        })
        episodeFiles = listVideosRecursively(extractDir).slice(0, maxNeededEpisodes)
      }

      if (episodeFiles.length === 0) {
        throw new Error(
          drama.externalMaterialUrl
            ? `该剧场未提供直链视频流，仅提供外链网盘素材 (${drama.externalMaterialUrl})。请先下载到云盘或本地文件夹，并在右侧选择「补充本地/云盘原片目录」后再启动。`
            : '未能从当前详情页提取到可下载的剧集视频直链，请确认已进入有播放源的短剧详情页或手动指定原片目录。'
        )
      }

      // Download cover poster or extract HD frame from episode 1
      const coverPath = join(outDir, 'cover.jpg')
      if (drama.coverUrl && /^https?:\/\//i.test(drama.coverUrl)) {
        await this.downloadFileWithReferer(drama.coverUrl, coverPath).catch(() => {})
      }
      if (!existsSync(coverPath)) {
        await execFileAsync(
          ffmpegExe,
          ['-y', '-ss', '3', '-i', episodeFiles[0], '-frames:v', '1', '-q:v', '2', coverPath],
          { timeout: 30000, windowsHide: true }
        ).catch(() => {})
      }

      // ==================== Step 2: FFmpeg Auto Cut & Anti-Duplication ====================
      let shortOutputPath = ''
      let longOutputPath = ''

      const vfFilter = input.enableDeduplication
        ? 'scale=iw*1.04:ih*1.04,crop=trunc(iw/1.04/2)*2:trunc(ih/1.04/2)*2,eq=contrast=1.03:saturation=1.05:brightness=0.01,setpts=PTS/1.03'
        : 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
      const afArgs = input.enableDeduplication ? ['-af', 'atempo=1.03'] : []

      if (needsShortVideo) {
        this.emit(
          {
            stage: 'editing_short',
            percent: 52,
            message: '正在使用 FFmpeg 自动合成 <3 分钟悬念卡点切片并进行画幅/色彩/声纹去重...'
          },
          `开始合成 TikTok / Facebook 短视频成片（上限 ${input.shortCutMaxSeconds} 秒，开启深度去重: ${input.enableDeduplication ? '是' : '否'}）`
        )

        const shortEps = episodeFiles.slice(0, Math.min(3, episodeFiles.length))
        const shortConcatTxt = join(workDir, 'concat_short.txt')
        writeFileSync(
          shortConcatTxt,
          shortEps.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
          'utf8'
        )

        shortOutputPath = join(outDir, `short_dedup_${drama.taskId}.mp4`)
        const maxSec = Math.max(30, Math.min(178, input.shortCutMaxSeconds || 135))

        await execFileAsync(
          ffmpegExe,
          [
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            shortConcatTxt,
            '-ss',
            '1.2',
            '-t',
            String(maxSec),
            '-vf',
            vfFilter,
            ...afArgs,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '23',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-map_metadata',
            '-1',
            '-movflags',
            '+faststart',
            shortOutputPath
          ],
          { timeout: 15 * 60 * 1000, windowsHide: true }
        )
        this.emit({ percent: 70 }, `短视频高潮切片去重渲染完成: ${shortOutputPath}`)
      }

      if (needsLongVideo) {
        this.emit(
          {
            stage: 'editing_long',
            percent: 76,
            message: `正在使用 FFmpeg 将前 ${episodeFiles.length} 集免费集自动合并为 YouTube 中长视频并去重...`
          },
          `开始合成 YouTube 多集连播中长视频（共合并 ${episodeFiles.length} 集）...`
        )

        const longConcatTxt = join(workDir, 'concat_long.txt')
        writeFileSync(
          longConcatTxt,
          episodeFiles.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
          'utf8'
        )

        longOutputPath = join(outDir, `youtube_compilation_${drama.taskId}.mp4`)
        await execFileAsync(
          ffmpegExe,
          [
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            longConcatTxt,
            '-ss',
            '1.2',
            '-vf',
            vfFilter,
            ...afArgs,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '24',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-map_metadata',
            '-1',
            '-movflags',
            '+faststart',
            longOutputPath
          ],
          { timeout: 35 * 60 * 1000, windowsHide: true }
        )
        this.emit({ percent: 92 }, `YouTube 多集合集长视频渲染完成: ${longOutputPath}`)
      }

      // ==================== Step 3: Build Platform-Specific Copywriting & Dispatch ====================
      this.emit(
        {
          stage: 'dispatching',
          percent: 96,
          message: '正在按各平台归因规则生成专属链接/口令发布任务并启动自动上传...'
        },
        '正在向目标防关联账号环境派发自动化发布任务...'
      )

      const createdTaskIds: string[] = []
      const theaterTag = (drama.theaterName || '').replace(/[^a-zA-Z0-9]/g, '')
      const baseTags = ['drama', 'ShortDrama', 'movie', 'tvseries', ...(theaterTag ? [theaterTag] : [])]

      for (const target of targets) {
        const plat = target.platform as 'tiktok' | 'youtube' | 'facebook'
        const spread = this.pickSpreadForPlatform(drama, plat)
        const { title, description } = this.composePlatformCopy(
          drama,
          plat,
          spread,
          input.hideTitleOnTikTok
        )

        const isYt = plat === 'youtube'
        const task = this.db.createTask({
          title,
          description,
          tags: baseTags,
          contentType: isYt ? 'long_video' : 'short_video',
          mediaPaths: [isYt ? longOutputPath : shortOutputPath],
          coverPath: existsSync(coverPath) ? coverPath : undefined,
          platform: target.platform,
          profileId: target.profileId,
          visibility: input.visibility || 'public'
        })
        createdTaskIds.push(task.id)
      }

      this.onTasksCreated?.()
      this.taskRunner.triggerImmediateTick()

      this.emit(
        {
          running: false,
          stage: 'done',
          percent: 100,
          message: `全自动剪辑完成！已派发 ${createdTaskIds.length} 个自动发布任务正在后台上传发布`,
          createdTaskIds
        },
        `已成功派发 ${createdTaskIds.length} 个平台自动发布任务，浏览器队列已接管自动上传直至发布完成！`
      )

      return createdTaskIds
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.emit(
        {
          running: false,
          stage: 'error',
          error: msg,
          message: `流水线中断: ${msg}`
        },
        `错误: ${msg}`
      )
      throw err
    }
  }

  private pickSpreadForPlatform(
    drama: ExtractedDramaInfo,
    platform: 'tiktok' | 'youtube' | 'facebook'
  ): PlatformSpreadMaterial {
    const map = drama.spreadByPlatform || {}
    if (map[platform]) return map[platform]!
    const fallback = map.facebook || map.tiktok || map.youtube || map.instagram
    return (
      fallback || {
        platform
      }
    )
  }

  private composePlatformCopy(
    drama: ExtractedDramaInfo,
    platform: 'tiktok' | 'youtube' | 'facebook',
    spread: PlatformSpreadMaterial,
    hideTitleOnTikTok: boolean
  ): { title: string; description: string } {
    const code = spread.promoCode?.trim() || ''
    const link = spread.dramaLink?.trim() || spread.appLink?.trim() || ''
    const rawOfficialCopy = spread.promoCopywriting?.trim() || ''
    const appName = drama.theaterName?.trim() || 'ShortDrama'

    if (platform === 'tiktok') {
      if (hideTitleOnTikTok) {
        // Official Feishu TikTok SOP (<1000 followers): DO NOT expose drama title; highlight promo search code!
        const hookTitle = code
          ? `Wait till the end... 😱 Search code "${code}" on ${appName} to watch the full story!`
          : `Wait for the twist at the end! 😱🔥`
        let safeCopy = rawOfficialCopy
        if (drama.title && safeCopy) {
          safeCopy = safeCopy.split(drama.title).join('this drama')
        }
        if (!safeCopy) {
          safeCopy = code
            ? `Install "${appName}" app & search code "${code}" to watch all episodes!${link ? `\n🔗 ${link}` : ''}`
            : link
              ? `Watch full series here 👇\n${link}`
              : drama.synopsis || ''
        }
        return { title: hookTitle.slice(0, 90), description: safeCopy }
      }

      return {
        title: `${drama.title}${code ? ` (Code: ${code})` : ''}`.slice(0, 90),
        description:
          rawOfficialCopy ||
          [
            link ? `👇Watch the full\n🔗${link}` : '',
            code ? `Search "${code}" on ${appName} to view the whole series!` : '',
            drama.synopsis || ''
          ]
            .filter(Boolean)
            .join('\n')
      }
    }

    if (platform === 'youtube') {
      const ytTitle = `${drama.title} | Full Episodes Preview${code ? ` (Code: ${code})` : ''}`.slice(
        0,
        98
      )
      const ytDesc =
        rawOfficialCopy ||
        [
          link ? `👇 Watch the full drama series here:\n🔗 ${link}` : '',
          spread.appLink && spread.appLink !== link ? `📱 Download App: ${spread.appLink}` : '',
          code ? `🔑 Or install "${appName}" and search code: "${code}"` : '',
          drama.synopsis ? `\n📖 Storyline:\n${drama.synopsis}` : ''
        ]
          .filter(Boolean)
          .join('\n')
      return { title: ytTitle, description: ytDesc }
    }

    // Facebook: Feishu SOP Chapter 6 — clickable short-drama link + code right inside post body
    const fbTitle = hideTitleOnTikTok ? '' : drama.title
    const fbDesc =
      rawOfficialCopy ||
      [
        link ? `👇Watch the full\n🔗${link}` : '',
        code ? `look up "${code}", and view the whole series!` : '',
        drama.synopsis ? `🌟 ${drama.synopsis}` : ''
      ]
        .filter(Boolean)
        .join('\n')

    return { title: fbTitle, description: fbDesc }
  }

  private downloadFileWithReferer(url: string, destPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const doGet = (targetUrl: string): void => {
        const client = targetUrl.startsWith('https:') ? https : http
        const req = client.get(
          targetUrl,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
              Referer: 'https://haiwai.yd126.com/'
            }
          },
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
              reject(new Error(`下载素材失败 (HTTP ${res.statusCode})`))
              return
            }
            const out = createWriteStream(destPath)
            res.pipe(out)
            out.on('finish', () => out.close(() => resolve()))
            out.on('error', reject)
          }
        )
        req.setTimeout(90000, () => req.destroy(new Error('素材下载连接超时')))
        req.on('error', reject)
      }
      doGet(url)
    })
  }
}
