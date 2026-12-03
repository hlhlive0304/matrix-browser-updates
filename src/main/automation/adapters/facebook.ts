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
        label: 'Facebook 公共主页链接 (选填，留空则默认发个人号)',
        placeholder: 'https://www.facebook.com/yourpage',
        description: '若填写公共主页地址，发布时将自动前往该主页并尝试切换为主页身份发布'
      }
    ]
  }

  async publish(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { task } = ctx
    if (!task.mediaPaths || task.mediaPaths.length === 0) {
      throw new Error('未选择要上传的 Facebook 媒体文件')
    }
    for (const p of task.mediaPaths) {
      if (!existsSync(p)) {
        throw new Error(`本地媒体文件不存在: ${p}`)
      }
    }

    await this.ensureLoggedInAndSwitchIdentity(ctx)

    if (task.contentType === 'short_video') {
      return this.publishReels(ctx)
    }
    return this.publishFeedPostOrLongVideo(ctx)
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

    // Optional: if user configured a Facebook Page, check if "Switch Now" / "立即切换" banner is shown
    if (pageUrl) {
      const switchBtn = await findFirstVisible(
        page,
        [
          '[aria-label="Switch Now"]',
          '[aria-label="Switch"]',
          '[aria-label="立即切换"]',
          '[role="button"]:has-text("Switch Now")',
          '[role="button"]:has-text("立即切换")'
        ],
        3500
      )
      if (switchBtn) {
        log('info', '检测到 Facebook 公共主页身份切换提示，正在切换为主页身份...')
        await humanClick(page, switchBtn)
        await humanSleep(3000, 4500)
      }
    }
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
    log('info', 'Reels 视频已挂载，等待视频预览加载...')
    await humanSleep(3500, 5500)

    // Reels wizard normally has 2 "Next" steps (Audio/Crop -> Details)
    for (let step = 1; step <= 2; step++) {
      const nextBtn = await findFirstVisible(
        page,
        [
          '[aria-label="Next"]',
          '[aria-label="下一步"]',
          '[role="button"]:has-text("Next")',
          '[role="button"]:has-text("下一步")'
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
      [
        '[contenteditable="true"][role="textbox"]',
        'div[aria-placeholder*="Describe your reel"]',
        'div[aria-placeholder*="描述"]'
      ],
      10000
    )

    if (descEditor && captionText) {
      log('info', '正在拟人化输入 Facebook Reels 描述与话题标签...')
      await humanType(page, descEditor, captionText.slice(0, 2200), { clearExisting: false })
      await humanSleep(1000, 1800)
    }

    const publishBtn = await findFirstVisible(
      page,
      [
        '[aria-label="Publish"]',
        '[aria-label="发布"]',
        '[role="button"]:has-text("Publish")',
        '[role="button"]:has-text("发布")'
      ],
      15000
    )

    if (publishBtn) {
      await humanClick(page, publishBtn)
      log('info', '已点击 Publish 发布按钮，等待 Reels 提交完成...')
      await humanSleep(5000, 7500)
      log('success', 'Facebook Reels 短视频发布完成')
    } else {
      await waitForUserIntervention(
        'Reels 视频与文案已准备就绪，请在窗口中点击「发布 (Publish)」按钮，完成后点击客户端「继续执行」。'
      )
    }

    return {}
  }

  private async publishFeedPostOrLongVideo(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { page, profile, task, log, waitForUserIntervention } = ctx
    const pageUrl = profile.platformExtra?.fbPageUrl?.trim()
    if (pageUrl && page.url() !== pageUrl) {
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await humanSleep(2500, 3800)
    }

    const isLongVideo = task.contentType === 'long_video'
    log('info', `准备在 Facebook 发布${isLongVideo ? '横屏长视频帖子' : '图文动态'}...`)

    // Open composer modal via "Photo/video" button or "What's on your mind" trigger
    const composerTrigger = await findFirstVisible(
      page,
      [
        '[role="button"]:has-text("Photo/video")',
        '[role="button"]:has-text("照片/视频")',
        '[role="button"]:has-text("相片／影片")',
        '[role="button"]:has-text("What\'s on your mind")',
        '[role="button"]:has-text("在想些什么")',
        '[aria-label="Create a post"]'
      ],
      12000
    )

    if (composerTrigger) {
      await humanClick(page, composerTrigger)
      await humanSleep(1800, 2800)
    } else {
      await waitForUserIntervention(
        '请在当前 Facebook 页面点开发帖弹窗（创建帖子 / 照片或视频），然后点击客户端「继续执行」。'
      )
    }

    // Ensure file input inside dialog is available
    let dialogFileInput = page.locator('[role="dialog"] input[type="file"]').first()
    if ((await dialogFileInput.count()) === 0) {
      const addMediaBtn = await findFirstVisible(
        page,
        [
          '[role="dialog"] [aria-label*="Photo/video"]',
          '[role="dialog"] [aria-label*="照片/视频"]'
        ],
        5000
      )
      if (addMediaBtn) {
        await humanClick(page, addMediaBtn)
        await humanSleep(1000, 1600)
      }
      dialogFileInput = page.locator('input[type="file"]').first()
    }

    if ((await dialogFileInput.count()) === 0) {
      await waitForUserIntervention(
        '未检测到发帖弹窗中的媒体文件上传框，请在弹窗内点击「添加照片/视频」图标后点击「继续执行」。'
      )
      dialogFileInput = page.locator('input[type="file"]').first()
    }

    if (isLongVideo) {
      log('info', `正在上传长视频文件: ${task.mediaPaths[0]}`)
      await dialogFileInput.setInputFiles(task.mediaPaths[0])
    } else {
      log('info', `正在上传 ${task.mediaPaths.length} 张帖子图片...`)
      await dialogFileInput.setInputFiles(task.mediaPaths)
    }
    await humanSleep(2500, 4500)

    const fullText = formatCaptionWithTags(
      [task.title.trim(), task.description.trim()].filter(Boolean).join('\n\n'),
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
      log('info', '正在拟人化输入 Facebook 帖子正文与话题标签...')
      await humanType(page, textBox, fullText, { clearExisting: false })
      await humanSleep(1200, 2200)
    }

    // Wait until Post / Next button becomes clickable (large videos take time to pre-upload)
    log('info', '等待媒体预上传就绪并提交发布...')
    const postSelectors = [
      '[role="dialog"] [aria-label="Post"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="发布"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="Next"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="下一步"]:not([aria-disabled="true"])'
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
        '媒体与文案已填入，请在发帖弹窗内确认上传完成并手动点击「发布 (Post)」，随后点击客户端「继续执行」。'
      )
      return {}
    }

    await humanClick(page, submitBtn)
    await humanSleep(2500, 4000)

    // New Facebook composer sometimes shows a second "Post" confirmation step after "Next"
    const secondPostBtn = await findFirstVisible(
      page,
      [
        '[role="dialog"] [aria-label="Post"]:not([aria-disabled="true"])',
        '[role="dialog"] [aria-label="发布"]:not([aria-disabled="true"])'
      ],
      4000
    )
    if (secondPostBtn) {
      await humanClick(page, secondPostBtn)
      await humanSleep(4000, 6000)
    } else {
      await humanSleep(3500, 5500)
    }

    log('success', 'Facebook 内容发布流程执行完毕')
    return {}
  }
}
