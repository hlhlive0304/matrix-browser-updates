import { existsSync } from 'fs'
import type { AdapterExecutionContext, IPlatformAdapter, PublishResult } from './base'
import {
  findFirstVisible,
  humanClick,
  humanSleep,
  humanType
} from '../humanize'

export class TikTokAdapter implements IPlatformAdapter {
  readonly descriptor = {
    id: 'tiktok',
    name: 'TikTok',
    badgeColor: '#111827',
    loginUrl: 'https://www.tiktok.com/login',
    creatorUrl: 'https://www.tiktok.com/tiktokstudio/upload',
    supportedContentTypes: ['short_video', 'long_video', 'image_text'] as const
  }

  async publish(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { page, task, log, waitForUserIntervention } = ctx

    if (!task.mediaPaths || task.mediaPaths.length === 0) {
      throw new Error('未选择要上传的 TikTok 媒体文件')
    }
    for (const p of task.mediaPaths) {
      if (!existsSync(p)) {
        throw new Error(`本地媒体文件不存在: ${p}`)
      }
    }

    log('info', '正在打开 TikTok Studio 上传中心检查登录状态...')
    await page.goto('https://www.tiktok.com/tiktokstudio/upload', {
      waitUntil: 'domcontentloaded',
      timeout: 45000
    })
    await humanSleep(2500, 4000)

    if (page.url().includes('/login')) {
      log('warn', '检测到当前环境尚未登录 TikTok，已挂起等待手动登录')
      await waitForUserIntervention(
        '检测到该环境尚未登录 TikTok。请在已打开的浏览器窗口完成登录（登录态将永久保存在该独立环境中），完成后点击客户端「继续执行」。'
      )
      await page.goto('https://www.tiktok.com/tiktokstudio/upload', {
        waitUntil: 'domcontentloaded',
        timeout: 45000
      })
      await humanSleep(2500, 4000)
    }

    if (page.url().includes('/login')) {
      throw new Error('仍未检测到有效的 TikTok 登录态，任务终止')
    }
    log('success', 'TikTok Studio 登录态有效')

    // Locate file input in main frame or upload iframe
    let fileInput = page.locator('input[type="file"]').first()
    if ((await fileInput.count()) === 0) {
      for (const frame of page.frames()) {
        const frameInput = frame.locator('input[type="file"]').first()
        if ((await frameInput.count()) > 0) {
          fileInput = frameInput
          break
        }
      }
    }

    if ((await fileInput.count()) === 0) {
      await waitForUserIntervention(
        '未自动检测到 TikTok 上传文件选择器，请确认页面已加载到 TikTok Studio 上传界面后点击「继续执行」。'
      )
      fileInput = page.locator('input[type="file"]').first()
    }

    const isPhotoMode = task.contentType === 'image_text'
    if (isPhotoMode) {
      log('info', `正在以 TikTok 图文模式上传 ${task.mediaPaths.length} 张图片...`)
      await fileInput.setInputFiles(task.mediaPaths)
    } else {
      log(
        'info',
        `正在上传 TikTok ${task.contentType === 'long_video' ? '横屏长视频' : '短视频'}: ${task.mediaPaths[0]}`
      )
      await fileInput.setInputFiles(task.mediaPaths[0])
    }

    log('info', '文件已提交至上传组件，等待媒体上传与编辑器初始化...')
    await humanSleep(3000, 5000)

    // Photo mode often displays an optional dedicated Title input
    if (isPhotoMode && task.title.trim()) {
      const photoTitleInput = await findFirstVisible(
        page,
        [
          'input[placeholder*="Add a title"]',
          'input[placeholder*="添加标题"]',
          'input[data-e2e*="title"]'
        ],
        6000
      )
      if (photoTitleInput) {
        log('info', '正在输入 TikTok 图文标题...')
        await humanType(page, photoTitleInput, task.title.trim().slice(0, 90), {
          clearExisting: true
        })
        await humanSleep(500, 900)
      }
    }

    // Locate rich-text caption editor (Draft.js / Lexical)
    const captionEditor = await findFirstVisible(
      page,
      [
        '.public-DraftEditor-content[contenteditable="true"]',
        '[data-e2e="caption-input"] [contenteditable="true"]',
        'div[contenteditable="true"][role="combobox"]',
        'div[contenteditable="true"]'
      ],
      25000
    )

    if (captionEditor) {
      const baseText = isPhotoMode
        ? task.description.trim() || task.title.trim()
        : [task.title.trim(), task.description.trim()].filter(Boolean).join('\n\n')

      log('info', '正在拟人化输入 TikTok 文案与 #话题标签...')
      await humanType(page, captionEditor, baseText.slice(0, 2000), { clearExisting: true })

      // Type hashtags one by one and confirm autocomplete or space
      for (const rawTag of task.tags) {
        const cleanTag = rawTag.trim().replace(/^#+/, '')
        if (!cleanTag) continue
        await page.keyboard.type(` #${cleanTag}`, { delay: 55 })
        await humanSleep(650, 1100)
        await page.keyboard.press('Enter').catch(() => {})
        await humanSleep(250, 450)
      }
    } else {
      log('warn', '未定位到文案输入框，将在发布前交由人工核对')
    }

    // Wait for upload completion: ensure Post button is enabled and upload progress reaches ready state
    log('info', '正在等待 TikTok 媒体上传进度达 100%...')
    const postBtnSelectors = [
      'button[data-e2e="post_video_button"]',
      'button:has-text("Post"):not([disabled])',
      'button:has-text("发布"):not([disabled])'
    ]

    const uploadDeadline = Date.now() + 15 * 60 * 1000
    let readyPostBtn = null
    while (Date.now() < uploadDeadline) {
      readyPostBtn = await findFirstVisible(page, postBtnSelectors, 3000)
      if (readyPostBtn) {
        const isDisabled = await readyPostBtn.getAttribute('aria-disabled').catch(() => null)
        const htmlDisabled = await readyPostBtn.isDisabled().catch(() => false)
        if (!htmlDisabled && isDisabled !== 'true') {
          break
        }
      }
      await humanSleep(2000, 3500)
    }

    if (!readyPostBtn) {
      await waitForUserIntervention(
        '媒体与文案已填写，但未检测到可点击的「Post / 发布」按钮（可能视频仍在转码或页面弹窗遮挡），请在浏览器窗口手动点击发布后点击「继续执行」。'
      )
      return {}
    }

    await humanSleep(1000, 2000)
    await humanClick(page, readyPostBtn)
    log('info', '已点击 Post 发布按钮，检测是否有二次确认弹窗...')
    await humanSleep(2500, 4000)

    // Handle optional "Continue to post" / "Post now" modal
    const confirmModalBtn = await findFirstVisible(
      page,
      [
        'button:has-text("Post now")',
        'button:has-text("Continue to post")',
        'button:has-text("立即发布")',
        'button:has-text("继续发布")'
      ],
      4500
    )
    if (confirmModalBtn) {
      await humanClick(page, confirmModalBtn)
      await humanSleep(3000, 4500)
    } else {
      await humanSleep(2500, 4000)
    }

    log('success', 'TikTok 内容发布流程执行完毕')
    return {}
  }
}
