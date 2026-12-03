import { existsSync } from 'fs'
import type { AdapterExecutionContext, IPlatformAdapter, PublishResult } from './base'
import {
  findFirstVisible,
  formatCaptionWithTags,
  humanClick,
  humanSleep,
  humanType
} from '../humanize'

export class FacebookAdapter implements IPlatformAdapter {
  readonly descriptor = {
    id: 'facebook',
    name: 'Facebook',
    badgeColor: '#1877F2',
    loginUrl: 'https://www.facebook.com/login',
    creatorUrl: 'https://www.facebook.com',
    supportedContentTypes: ['short_video', 'long_video', 'image_text'] as const,
    extraAccountFields: [
      {
        key: 'fbPageUrl',
        label: 'Facebook 公共主页链接 (短剧教程推荐创建公共主页挂链，留空则发个人号)',
        placeholder: 'https://www.facebook.com/profile.php?id=... 或主页链接',
        description: '填入后发布时将自动打开该公共主页并切换为主页身份发帖挂推广链接'
      },
      {
        key: 'fbShortVideoChannel',
        label: '短视频发布通道 (留空默认按短剧教程走「照片/视频」发帖挂蓝链；填 reels 则走 Reels)',
        placeholder: '默认留空即可 (教程推荐发帖挂链模式)',
        description: '主页「照片/视频」发帖模式支持视频说明里的短剧推广链接直接蓝字点击跳转'
      }
    ]
  }

  async publish(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { task, profile } = ctx
    if (!task.mediaPaths || task.mediaPaths.length === 0) {
      throw new Error('未选择要上传的 Facebook 媒体文件')
    }
    for (const p of task.mediaPaths) {
      if (!existsSync(p)) {
        throw new Error(`本地媒体文件不存在: ${p}`)
      }
    }

    await this.ensureLoggedInAndSwitchIdentity(ctx)

    const channelPref = (profile.platformExtra?.fbShortVideoChannel || '').trim().toLowerCase()
    if (task.contentType === 'short_video' && channelPref === 'reels') {
      return this.publishReels(ctx)
    }

    // Default for short_video, long_video, and image_text:
    // Exact workflow from Feishu Short-Drama SOP ("照片/视频" -> "创建帖子" -> 粘贴推广文案与链接 -> 上传短剧切片 -> 点击"发帖")
    return this.publishFeedPostOrVideo(ctx)
  }

  private async ensureLoggedInAndSwitchIdentity(ctx: AdapterExecutionContext): Promise<void> {
    const { page, profile, log, waitForUserIntervention } = ctx
    const pageUrl = profile.platformExtra?.fbPageUrl?.trim()
    const entryUrl = pageUrl || 'https://www.facebook.com/'

    log('info', `正在访问 Facebook (${entryUrl}) 检查登录态...`)
    await page.goto(entryUrl, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await humanSleep(2500, 4000)

    const loginInput = await findFirstVisible(
      page,
      ['input[name="email"]', 'form[action*="/login"] input[name="pass"]'],
      2500
    )

    if (loginInput || page.url().includes('/login')) {
      log('warn', '检测到当前环境尚未登录 Facebook，已挂起等待手动登录')
      await waitForUserIntervention(
        '检测到该环境尚未登录 Facebook。请在已打开的浏览器窗口完成登录（一次登录永久有效），完成后点击客户端「继续执行」。'
      )
      await page.goto(entryUrl, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await humanSleep(2500, 4000)
    }

    log('success', 'Facebook 登录态有效')

    // Automatically click "立即切换 / Switch Now" when visiting a managed Facebook Page
    if (pageUrl) {
      const switchBtn = await findFirstVisible(
        page,
        [
          '[aria-label="立即切换"]',
          '[aria-label="切换"]',
          '[aria-label="Switch Now"]',
          '[aria-label="Switch"]',
          '[role="button"]:has-text("立即切换")',
          '[role="button"]:has-text("Switch Now")'
        ],
        4000
      )
      if (switchBtn) {
        log('info', '检测到公共主页身份切换按钮，正在切换为公共主页身份...')
        await humanClick(page, switchBtn)
        await humanSleep(3200, 4800)
      }
    }
  }

  /**
   * Standard Short-Drama Promotion Workflow (Feishu SOP Chapter 6):
   * 1. Click "照片/视频" (Photo/video) on Home or Public Page
   * 2. Paste promo copywriting + clickable short-drama link / code into "分享你的新鲜事吧！"
   * 3. Upload edited short-drama video (<3 mins recommended) or images
   * 4. Wait for upload ready and click "发帖" / "发布" / "Post"
   */
  private async publishFeedPostOrVideo(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { page, profile, task, log, waitForUserIntervention } = ctx
    const pageUrl = profile.platformExtra?.fbPageUrl?.trim()
    if (pageUrl && !page.url().includes(pageUrl.replace(/^https?:\/\/(www\.)?facebook\.com/i, ''))) {
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await humanSleep(2500, 3800)
    }

    const isVideo = task.contentType === 'short_video' || task.contentType === 'long_video'
    log(
      'info',
      `正在按短剧推广标准流程打开发帖框 (${isVideo ? '视频帖挂推广链接模式' : '图文动态模式'})...`
    )

    // Step 1: Click green "照片/视频" (Photo/video) or "分享你的新鲜事" composer trigger
    const composerTrigger = await findFirstVisible(
      page,
      [
        '[role="button"]:has-text("照片/视频")',
        '[role="button"]:has-text("Photo/video")',
        '[role="button"]:has-text("相片／影片")',
        '[role="button"]:has-text("分享你的新鲜事")',
        '[role="button"]:has-text("在想些什么")',
        '[role="button"]:has-text("What\'s on your mind")',
        '[aria-label="发帖"]',
        '[aria-label="Create a post"]'
      ],
      14000
    )

    if (composerTrigger) {
      await humanClick(page, composerTrigger)
      await humanSleep(1800, 3000)
    } else {
      await waitForUserIntervention(
        '未自动定位到主页顶部的「照片/视频」按钮（若在公共主页请确认已切换为主页身份），请在窗口手动点开「创建帖子」弹窗后点击「继续执行」。'
      )
    }

    // Step 2: Fill promo text + clickable drama link FIRST or alongside media upload (matching SOP Fig. 2)
    const fullText = formatCaptionWithTags(
      [task.title.trim(), task.description.trim()].filter(Boolean).join('\n'),
      task.tags
    )

    const textBox = await findFirstVisible(
      page,
      [
        '[role="dialog"] [contenteditable="true"][role="textbox"]',
        '[contenteditable="true"][role="textbox"]'
      ],
      10000
    )

    if (textBox && fullText) {
      log('info', '正在拟人化输入短剧推广文案与下载链接/口令...')
      await humanType(page, textBox, fullText, { clearExisting: false })
      await humanSleep(1000, 1800)
    }

    // Step 3: Attach video or images into "添加照片/视频" file input
    let dialogFileInput = page.locator('[role="dialog"] input[type="file"]').first()
    if ((await dialogFileInput.count()) === 0) {
      const addMediaBtn = await findFirstVisible(
        page,
        [
          '[role="dialog"] [aria-label*="照片/视频"]',
          '[role="dialog"] [aria-label*="添加照片/视频"]',
          '[role="dialog"] [aria-label*="Photo/video"]',
          '[role="dialog"] [role="button"]:has-text("添加照片/视频")',
          '[role="dialog"] [role="button"]:has-text("Add photos/videos")'
        ],
        5000
      )
      if (addMediaBtn) {
        await humanClick(page, addMediaBtn)
        await humanSleep(900, 1500)
      }
      dialogFileInput = page.locator('[role="dialog"] input[type="file"], input[type="file"]').first()
    }

    if ((await dialogFileInput.count()) === 0) {
      await waitForUserIntervention(
        '请在「创建帖子」弹窗内点击一下绿色的「照片/视频」图标展开上传区域，随后点击客户端「继续执行」。'
      )
      dialogFileInput = page.locator('input[type="file"]').first()
    }

    if (isVideo) {
      log('info', `正在上传短剧推广视频文件: ${task.mediaPaths[0]}`)
      await dialogFileInput.setInputFiles(task.mediaPaths[0])
    } else {
      log('info', `正在上传 ${task.mediaPaths.length} 张图片...`)
      await dialogFileInput.setInputFiles(task.mediaPaths)
    }
    await humanSleep(3000, 5000)

    // Step 4: Wait until bottom "发帖" / "发布" / "Post" button becomes enabled
    log('info', '等待视频加载就绪并点击底部「发帖」按钮...')
    const postSelectors = [
      '[role="dialog"] [aria-label="发帖"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="发布"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="Post"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="下一步"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="Next"]:not([aria-disabled="true"])',
      '[role="dialog"] [role="button"]:has-text("发帖"):not([aria-disabled="true"])'
    ]

    let submitBtn = null
    const deadline = Date.now() + 15 * 60 * 1000
    while (Date.now() < deadline) {
      submitBtn = await findFirstVisible(page, postSelectors, 3000)
      if (submitBtn) break
      await humanSleep(2000, 3500)
    }

    if (!submitBtn) {
      await waitForUserIntervention(
        '短剧视频与推广链接已填入，请在弹窗内确认视频上传完毕并点击底部「发帖」，随后点击客户端「继续执行」。'
      )
      return {}
    }

    await humanClick(page, submitBtn)
    log('info', '已点击「发帖」，检查是否有二次发布确认步...')
    await humanSleep(2800, 4200)

    // Some Facebook Pages show a two-step "下一步 (Next)" -> "发帖 / 发布 (Post)" dialog
    const secondSubmitBtn = await findFirstVisible(
      page,
      [
        '[role="dialog"] [aria-label="发帖"]:not([aria-disabled="true"])',
        '[role="dialog"] [aria-label="发布"]:not([aria-disabled="true"])',
        '[role="dialog"] [aria-label="Post"]:not([aria-disabled="true"])'
      ],
      4500
    )
    if (secondSubmitBtn) {
      await humanClick(page, secondSubmitBtn)
      await humanSleep(5000, 7500)
    } else {
      await humanSleep(4500, 6500)
    }

    log('success', 'Facebook 短剧视频帖（含推广链接/口令）发布完成！')
    return {}
  }

  private async publishReels(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { page, task, log, waitForUserIntervention } = ctx
    const videoPath = task.mediaPaths[0]

    log('info', '正在进入 Facebook Reels 创作台上传竖屏短视频...')
    await page.goto('https://www.facebook.com/reels/create', {
      waitUntil: 'domcontentloaded',
      timeout: 45000
    })
    await humanSleep(2500, 4000)

    const fileInput = page.locator('input[type="file"]').first()
    if ((await fileInput.count()) === 0) {
      await waitForUserIntervention(
        '未定位到 Facebook Reels 视频上传框，请在窗口确认已进入 Reels 创建页面后点击「继续执行」。'
      )
    }

    await page.locator('input[type="file"]').first().setInputFiles(videoPath)
    await humanSleep(3500, 5500)

    for (let step = 1; step <= 2; step++) {
      const nextBtn = await findFirstVisible(
        page,
        [
          '[aria-label="下一步"]',
          '[aria-label="Next"]',
          '[role="button"]:has-text("下一步")',
          '[role="button"]:has-text("Next")'
        ],
        12000
      )
      if (nextBtn) {
        await humanClick(page, nextBtn)
        await humanSleep(1800, 3000)
      }
    }

    const captionText = formatCaptionWithTags(
      [task.title.trim(), task.description.trim()].filter(Boolean).join('\n'),
      task.tags
    )
    const descEditor = await findFirstVisible(
      page,
      ['[contenteditable="true"][role="textbox"]'],
      10000
    )

    if (descEditor && captionText) {
      await humanType(page, descEditor, captionText.slice(0, 2200), { clearExisting: false })
      await humanSleep(1000, 1800)
    }

    const publishBtn = await findFirstVisible(
      page,
      [
        '[aria-label="发布"]',
        '[aria-label="发帖"]',
        '[aria-label="Publish"]',
        '[role="button"]:has-text("发布")',
        '[role="button"]:has-text("Publish")'
      ],
      15000
    )

    if (publishBtn) {
      await humanClick(page, publishBtn)
      await humanSleep(5000, 7500)
      log('success', 'Facebook Reels 短视频发布完成')
    } else {
      await waitForUserIntervention(
        'Reels 视频与文案已准备就绪，请在窗口中点击「发布」，完成后点击客户端「继续执行」。'
      )
    }

    return {}
  }
}
