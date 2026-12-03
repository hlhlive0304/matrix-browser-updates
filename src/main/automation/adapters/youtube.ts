import { existsSync } from 'fs'
import type { AdapterExecutionContext, IPlatformAdapter, PublishResult } from './base'
import {
  findFirstVisible,
  formatCaptionWithTags,
  humanClick,
  humanSleep,
  humanType
} from '../humanize'

export class YouTubeAdapter implements IPlatformAdapter {
  readonly descriptor = {
    id: 'youtube',
    name: 'YouTube',
    badgeColor: '#FF0000',
    loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube',
    creatorUrl: 'https://studio.youtube.com',
    supportedContentTypes: ['short_video', 'long_video', 'image_text'] as const,
    extraAccountFields: [
      {
        key: 'ytChannelHandle',
        label: 'YouTube 频道 Handle (选填，用于快速发社区图文)',
        placeholder: '@yourchannel',
        description: '发社区图文帖子时可直接定位到 https://www.youtube.com/@yourchannel/posts'
      }
    ]
  }

  async publish(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { task } = ctx
    if (!task.mediaPaths || task.mediaPaths.length === 0) {
      throw new Error('未选择要上传的媒体文件')
    }
    for (const p of task.mediaPaths) {
      if (!existsSync(p)) {
        throw new Error(`本地媒体文件不存在: ${p}`)
      }
    }

    if (task.contentType === 'image_text') {
      return this.publishCommunityPost(ctx)
    }
    return this.publishVideo(ctx)
  }

  private async ensureLoggedInStudio(ctx: AdapterExecutionContext): Promise<void> {
    const { page, log, waitForUserIntervention } = ctx
    log('info', '正在打开 YouTube Studio 检查登录状态...')
    await page.goto('https://studio.youtube.com', { waitUntil: 'domcontentloaded', timeout: 45000 })
    await humanSleep(2000, 3200)

    if (page.url().includes('accounts.google.com')) {
      log('warn', '当前环境尚未登录 Google/YouTube 账号，已挂起等待手动登录')
      await waitForUserIntervention(
        '检测到该环境尚未登录 YouTube（Google 账号）。请在已打开的浏览器窗口完成登录（登录态将永久保存在当前环境中），完成后点击客户端「继续执行」。'
      )
      await page.goto('https://studio.youtube.com', { waitUntil: 'domcontentloaded', timeout: 45000 })
      await humanSleep(2500, 3500)
    }

    if (page.url().includes('accounts.google.com')) {
      throw new Error('仍未检测到有效的 YouTube Studio 登录态，任务终止')
    }
    log('success', 'YouTube Studio 登录态有效')
  }

  private async publishVideo(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { page, task, log, waitForUserIntervention } = ctx
    await this.ensureLoggedInStudio(ctx)

    const videoPath = task.mediaPaths[0]
    const isShorts = task.contentType === 'short_video'
    log('info', `准备上传 ${isShorts ? 'YouTube Shorts 短视频' : 'YouTube 横屏长视频'}: ${videoPath}`)

    // Step 1: Open upload modal if file input is not already present
    let fileInput = page.locator('ytcp-uploads-file-picker input[type="file"], input[type="file"][name="Filedata"]').first()
    if ((await fileInput.count()) === 0) {
      const createBtn = await findFirstVisible(
        page,
        [
          '#create-icon',
          'ytcp-button#create-icon',
          'button[aria-label*="Create"]',
          'button[aria-label*="创建"]',
          'ytcp-icon-button[aria-label*="Upload"]',
          '#upload-icon'
        ],
        15000
      )
      if (createBtn) {
        await humanClick(page, createBtn)
        await humanSleep(700, 1300)
        const uploadMenuItem = await findFirstVisible(
          page,
          [
            'tp-yt-paper-item#text-item-0',
            'ytcp-ve:has-text("Upload videos")',
            'ytcp-ve:has-text("上传视频")',
            'tp-yt-paper-item:has-text("Upload")',
            'tp-yt-paper-item:has-text("上传")'
          ],
          6000
        )
        if (uploadMenuItem) {
          await humanClick(page, uploadMenuItem)
          await humanSleep(800, 1500)
        }
      }
    }

    fileInput = page.locator('input[type="file"]').first()
    if ((await fileInput.count()) === 0) {
      await waitForUserIntervention(
        '未自动定位到 YouTube Studio 上传文件框（如首次进入频道需点击创建频道），请在窗口内点开「上传视频」弹窗后点击「继续执行」。'
      )
      fileInput = page.locator('input[type="file"]').first()
    }

    await fileInput.setInputFiles(videoPath)
    log('info', '视频文件已注入上传组件，等待详情编辑表单加载...')

    // Step 2: Fill Title & Description
    const titleBox = await findFirstVisible(
      page,
      [
        '#title-textarea #textbox[contenteditable="true"]',
        'ytcp-social-suggestions-textbox#title-textarea #textbox',
        '[aria-label*="Add a title"][contenteditable="true"]',
        '[aria-label*="添加标题"][contenteditable="true"]'
      ],
      30000
    )

    if (!titleBox) {
      await waitForUserIntervention('未检测到视频标题输入框，请检查浏览器窗口状态后点击「继续执行」。')
    } else {
      let finalTitle = task.title.trim()
      if (
        isShorts &&
        !/#shorts/i.test(finalTitle) &&
        !task.tags.some((t) => /^#?shorts$/i.test(t.trim()))
      ) {
        finalTitle = `${finalTitle} #Shorts`.slice(0, 100)
      } else {
        finalTitle = finalTitle.slice(0, 100)
      }
      log('info', `正在拟人化输入视频标题: ${finalTitle}`)
      await humanType(page, titleBox, finalTitle, { clearExisting: true })
    }

    await humanSleep(600, 1200)

    const descBox = await findFirstVisible(
      page,
      [
        '#description-textarea #textbox[contenteditable="true"]',
        'ytcp-social-suggestions-textbox#description-textarea #textbox',
        '[aria-label*="Tell viewers about your video"][contenteditable="true"]',
        '[aria-label*="向观看者介绍你的视频"][contenteditable="true"]'
      ],
      8000
    )
    const fullDescription = formatCaptionWithTags(task.description, task.tags)
    if (descBox && fullDescription) {
      log('info', '正在拟人化输入视频简介与话题标签...')
      await humanType(page, descBox, fullDescription.slice(0, 4900), { clearExisting: true })
    }

    // Optional custom thumbnail for long-form video
    if (task.coverPath && existsSync(task.coverPath) && !isShorts) {
      const thumbInput = page.locator('ytcp-thumbnails-compact-editor-uploader input[type="file"], #file-loader[type="file"]').first()
      if ((await thumbInput.count()) > 0) {
        log('info', '正在上传自定义视频缩略图封面...')
        await thumbInput.setInputFiles(task.coverPath).catch(() => {})
        await humanSleep(1000, 1800)
      }
    }

    // Step 3: Audience -> Not made for kids
    const notForKidsRadio = await findFirstVisible(
      page,
      [
        'tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]',
        '#audience tp-yt-paper-radio-button:nth-of-type(2)'
      ],
      10000
    )
    if (notForKidsRadio) {
      await humanClick(page, notForKidsRadio)
      log('info', '已勾选「内容不是面向儿童的」')
    }

    // Step 4: Click Next 3 times to reach Visibility step
    for (let step = 1; step <= 3; step++) {
      await humanSleep(800, 1400)
      const nextBtn = await findFirstVisible(page, ['#next-button', 'ytcp-button#next-button'], 10000)
      if (nextBtn) {
        await humanClick(page, nextBtn)
      }
    }

    await humanSleep(1000, 1800)

    // Step 5: Set Visibility (Public / Unlisted / Private)
    const visibilityMap: Record<string, string> = {
      public: 'PUBLIC',
      unlisted: 'UNLISTED',
      private: 'PRIVATE'
    }
    const radioName = visibilityMap[task.visibility] || 'PUBLIC'
    const visRadio = await findFirstVisible(
      page,
      [`tp-yt-paper-radio-button[name="${radioName}"]`],
      10000
    )
    if (visRadio) {
      await humanClick(page, visRadio)
      log('info', `已设置公开范围: ${radioName}`)
    }

    // Step 6: Wait until raw video file upload finishes (0%~99% uploading must complete before saving)
    log('info', '正在等待视频文件底层上传流完成 (100%)...')
    const uploadDeadline = Date.now() + 20 * 60 * 1000 // up to 20 mins for large long-form videos
    while (Date.now() < uploadDeadline) {
      const progressText = await page
        .locator('ytcp-video-upload-progress .progress-label')
        .first()
        .textContent()
        .catch(() => '')
      const label = (progressText || '').trim()
      const stillUploading =
        /uploading\s+\d+%|正在上传\s*\d+%/i.test(label) && !/100%/i.test(label)
      if (!stillUploading) {
        break
      }
      await humanSleep(2500, 4000)
    }

    // Extract share URL if displayed on dialog
    const shareUrlText = await page
      .locator('a.style-scope.ytcp-video-info[href*="youtu"]')
      .first()
      .getAttribute('href')
      .catch(() => undefined)

    // Click Done / Publish button
    const doneBtn = await findFirstVisible(page, ['#done-button', 'ytcp-button#done-button'], 12000)
    if (!doneBtn) {
      await waitForUserIntervention(
        '视频与元数据已填写完毕，请在浏览器窗口确认最后一步并点击「发布/保存」，随后点击客户端「继续执行」。'
      )
    } else {
      await humanClick(page, doneBtn)
      log('info', '已点击发布按钮，等待后台确认保存...')
      await humanSleep(4000, 6000)
    }

    log('success', 'YouTube 视频发布流程执行完毕')
    return { publishedUrl: shareUrlText || undefined }
  }

  private async publishCommunityPost(ctx: AdapterExecutionContext): Promise<PublishResult> {
    const { page, profile, task, log, waitForUserIntervention } = ctx
    const handle = profile.platformExtra?.ytChannelHandle?.trim()
    const targetUrl = handle
      ? `https://www.youtube.com/${handle.startsWith('@') ? handle : '@' + handle}/posts`
      : 'https://www.youtube.com'

    log('info', `正在进入 YouTube 准备发布社区图文动态 (${targetUrl})...`)
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await humanSleep(2500, 3800)

    const signInBtn = await findFirstVisible(
      page,
      ['a[href*="accounts.google.com/ServiceLogin"]'],
      3000
    )
    if (signInBtn) {
      await waitForUserIntervention(
        '检测到当前环境未登录 YouTube，请在弹出的窗口完成登录后点击「继续执行」。'
      )
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await humanSleep(2500, 3500)
    }

    // If on home page without direct post box, click topbar Create -> Create post
    let postInput = await findFirstVisible(
      page,
      [
        'ytd-backstage-post-dialog-renderer #contenteditable-root',
        '#post-text #contenteditable-root'
      ],
      4000
    )

    if (!postInput) {
      const topCreate = await findFirstVisible(
        page,
        [
          'ytd-topbar-menu-button-renderer button[aria-label*="Create"]',
          'ytd-topbar-menu-button-renderer button[aria-label*="创建"]',
          'button[aria-label="Create"]'
        ],
        8000
      )
      if (topCreate) {
        await humanClick(page, topCreate)
        await humanSleep(800, 1400)
        const createPostItem = await findFirstVisible(
          page,
          [
            'ytd-compact-link-renderer:has-text("Create post")',
            'ytd-compact-link-renderer:has-text("创建帖子")',
            'ytd-compact-link-renderer:has-text("发布帖子")'
          ],
          5000
        )
        if (createPostItem) {
          await humanClick(page, createPostItem)
          await humanSleep(2000, 3200)
        }
      }
      postInput = await findFirstVisible(
        page,
        [
          'ytd-backstage-post-dialog-renderer #contenteditable-root',
          '#contenteditable-root[contenteditable="true"]'
        ],
        8000
      )
    }

    if (!postInput) {
      await waitForUserIntervention(
        '请确认当前 YouTube 频道已开启社区帖子权限并在窗口中点开发帖框，然后点击「继续执行」。'
      )
      postInput = await findFirstVisible(page, ['#contenteditable-root[contenteditable="true"]'], 8000)
    }

    // Attach images if provided
    const imageBtn = await findFirstVisible(
      page,
      [
        '#image-button button',
        'yt-button-renderer#image-button',
        'button[aria-label*="Image"]',
        'button[aria-label*="图片"]'
      ],
      5000
    )
    if (imageBtn) {
      await humanClick(page, imageBtn)
      await humanSleep(700, 1200)
    }

    const imgFileInput = page.locator('input[type="file"][accept*="image"], input[type="file"]').first()
    if ((await imgFileInput.count()) > 0) {
      log('info', `正在上传 ${task.mediaPaths.length} 张社区帖子图片...`)
      await imgFileInput.setInputFiles(task.mediaPaths)
      await humanSleep(2500, 4500)
    }

    const bodyText = formatCaptionWithTags(
      task.title ? `${task.title}\n${task.description}` : task.description,
      task.tags
    )
    if (postInput && bodyText) {
      log('info', '正在输入社区图文正文...')
      await humanType(page, postInput, bodyText, { clearExisting: false })
      await humanSleep(1000, 1800)
    }

    const submitBtn = await findFirstVisible(
      page,
      ['#submit-button button', 'ytd-button-renderer#submit-button button'],
      8000
    )
    if (submitBtn) {
      await humanClick(page, submitBtn)
      await humanSleep(3000, 4500)
      log('success', 'YouTube 社区图文帖子发布完成')
    } else {
      await waitForUserIntervention('图文内容已填入，请在窗口中点击「发布」按钮，随后点击「继续执行」。')
    }

    return {}
  }
}
