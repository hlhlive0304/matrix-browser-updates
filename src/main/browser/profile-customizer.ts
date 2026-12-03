import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { BrowserProfile } from '@shared/types'

/**
 * Self-contained CSP-safe instant Chinese translator bookmarklet script.
 * Translates TikTok Studio, YouTube Studio, Facebook Creator/Reels, and general web UI into Simplified Chinese
 * with zero network requests (never blocked by CSP, never leaks Accept-Language headers, skips editable inputs).
 */
function buildChineseTranslatorBookmarklet(): string {
  const dictEntries: Array<[string, string]> = [
    // TikTok Studio Navigation & Dashboard (matching user's exact screenshot!)
    ['TikTok Studio', 'TikTok 创作者中心'],
    ['Upload', '上传作品'],
    ['MANAGE', '内容管理'],
    ['Home', '首页概览'],
    ['Posts', '作品列表'],
    ['Analytics', '数据分析'],
    ['Comments', '评论管理'],
    ['TOOLS', '创作工具'],
    ['Inspiration', '创作灵感'],
    ['Monetization', '创作者变现'],
    ['Creator Academy', '创作者学院'],
    ['Royalty-free sounds', '免版税音乐库'],
    ['OTHERS', '其他'],
    ['Feedback', '意见反馈'],
    ['Back to TikTok', '返回 TikTok 主站'],
    ['Key metrics', '核心数据指标'],
    ['Last 7 days', '最近 7 天'],
    ['Last 28 days', '最近 28 天'],
    ['Last 60 days', '最近 60 天'],
    ['Video views', '视频播放量'],
    ['Profile views', '主页访问量'],
    ['Likes', '点赞数'],
    ['Shares', '分享数'],
    ['Followers', '粉丝数'],
    ['Following', '关注数'],
    ['Est. rewards', '预估收益'],
    ['Recent posts', '近期发布作品'],
    ['No posts yet', '暂无已发布作品'],
    ['Latest comments', '最新评论'],
    ['No comments yet', '暂无评论'],
    ['Knowledge for you', '创作干货推荐'],
    ['Trending', '热门趋势'],
    ['Recommended', '为你推荐'],
    // TikTok Upload Page
    ['Select video to upload', '选择要上传的视频'],
    ['Select video', '选择视频文件'],
    ['Or drag and drop a file', '或将视频/图片文件拖放到此处'],
    ['Select files', '选择本地文件'],
    ['Description', '作品文案描述'],
    ['Hashtags', '话题标签'],
    ['Mention', '提及用户'],
    ['Cover', '视频封面'],
    ['Edit cover', '编辑封面'],
    ['Who can watch this video', '谁可以看此视频'],
    ['Everyone', '所有人公开可见'],
    ['Friends', '仅互关好友'],
    ['Only you', '仅自己私密可见'],
    ['When to post', '发布时间设置'],
    ['Now', '立即发布'],
    ['Schedule', '定时发布'],
    ['Post', '立即发布'],
    ['Discard', '放弃编辑'],
    ['Save draft', '保存草稿'],
    ['Run a copyright check', '开启版权音乐检测'],
    ['Show more', '展开更多设置'],
    ['Show less', '收起设置'],
    ['Allow users to', '允许观众进行以下互动'],
    ['Comment', '评论'],
    ['Duet', '合拍 (Duet)'],
    ['Stitch', '拼接 (Stitch)'],
    ['Replace', '更换文件'],
    // YouTube & YouTube Studio
    ['YouTube Studio', 'YouTube 工作室'],
    ['Dashboard', '控制面板'],
    ['Content', '内容管理'],
    ['Playlists', '播放列表'],
    ['Subtitles', '字幕管理'],
    ['Copyright', '版权检测'],
    ['Earn', '创收变现'],
    ['Customization', '频道定制'],
    ['Audio library', '音频曲库'],
    ['Settings', '设置'],
    ['Send feedback', '发送反馈'],
    ['Create', '创建'],
    ['Upload videos', '上传视频'],
    ['Go live', '开始直播'],
    ['Create post', '发布社区帖子'],
    ['Details', '详细信息'],
    ['Video elements', '视频元素'],
    ['Checks', '版权与合规定检'],
    ['Visibility', '公开范围'],
    ['Title (required)', '标题（必填）'],
    ['Thumbnail', '视频缩略图封面'],
    ['Upload file', '上传文件'],
    ['Audience', '受众设置'],
    ["Yes, it's made for kids", '是，内容面向儿童'],
    ["No, it's not made for kids", '否，内容不是面向儿童的'],
    ['Next', '下一步'],
    ['Back', '上一步'],
    ['Save', '保存并发布'],
    ['Publish', '立即发布'],
    ['Public', '公开'],
    ['Unlisted', '不公开列出'],
    ['Private', '私享（仅自己可见）'],
    ['Channel analytics', '频道数据分析'],
    ['Current subscribers', '当前订阅者人数'],
    ['Summary', '数据摘要'],
    ['Views', '观看次数'],
    ['Watch time (hours)', '观看时长（小时）'],
    ['Subscribers', '订阅者'],
    // Facebook & Reels
    ['Create reel', '创建 Reels 短视频'],
    ['Create post', '创建帖子'],
    ['Photo/video', '照片 / 视频'],
    ['Live video', '直播视频'],
    ['Professional dashboard', '专业控制面板'],
    ['Ad Center', '广告中心'],
    ['Meta Business Suite', 'Meta 商务管理套件'],
    ['Switch Now', '立即切换主页身份'],
    ['Notifications', '通知'],
    ['Messages', '消息'],
    ['Saved', '收藏夹'],
    // General Common Web Controls
    ['Sign in', '登录'],
    ['Log in', '登录'],
    ['Log out', '退出登录'],
    ['Sign out', '退出登录'],
    ['Search', '搜索'],
    ['Cancel', '取消'],
    ['Confirm', '确认'],
    ['Delete', '删除'],
    ['Edit', '编辑'],
    ['Close', '关闭'],
    ['Done', '完成'],
    ['Loading...', '正在加载...'],
    ['New Tab', '新标签页']
  ]

  const dictJson = JSON.stringify(Object.fromEntries(dictEntries))

  // Compact client-side toggle script (runs inside current tab when clicked)
  const jsCode = `(function(){
    var D=${dictJson};
    var lowerMap={};
    Object.keys(D).forEach(function(k){lowerMap[k.toLowerCase()]=D[k];});
    if(window.__matrixZhActive){
      window.__matrixZhActive=false;
      if(window.__matrixZhObs){window.__matrixZhObs.disconnect();window.__matrixZhObs=null;}
      document.querySelectorAll('[data-mx-orig]').forEach(function(el){
        if(el.childNodes.length===1&&el.childNodes[0].nodeType===3){
          el.childNodes[0].nodeValue=el.getAttribute('data-mx-orig');
        }
        el.removeAttribute('data-mx-orig');
      });
      var b=document.getElementById('__mx_zh_badge');
      if(b)b.remove();
      return;
    }
    function isEditable(el){
      while(el){
        if(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SCRIPT'||el.tagName==='STYLE'||el.isContentEditable)return true;
        el=el.parentElement;
      }
      return false;
    }
    function translateRoot(root){
      var walker=document.createTreeWalker(root||document.body,NodeFilter.SHOW_TEXT,null);
      var n;
      while((n=walker.nextNode())){
        var p=n.parentElement;
        if(!p||isEditable(p))continue;
        var raw=n.nodeValue||'';
        var trimmed=raw.trim();
        if(!trimmed||trimmed.length>80)continue;
        var hit=D[trimmed]||lowerMap[trimmed.toLowerCase()];
        if(!hit){
          var m1=trimmed.match(/^Last\\s+(\\d+)\\s+days$/i);
          if(m1)hit='最近 '+m1[1]+' 天';
        }
        if(hit&&trimmed!==hit){
          if(!p.hasAttribute('data-mx-orig'))p.setAttribute('data-mx-orig',raw);
          n.nodeValue=raw.replace(trimmed,hit);
        }
      }
    }
    window.__matrixZhActive=true;
    translateRoot(document.body);
    window.__matrixZhObs=new MutationObserver(function(){
      if(window.__matrixZhActive)translateRoot(document.body);
    });
    window.__matrixZhObs.observe(document.body,{childList:true,subtree:true});
    var badge=document.createElement('div');
    badge.id='__mx_zh_badge';
    badge.textContent='已转中文 · 点击还原英文';
    badge.style.cssText='position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#059669;color:#fff;padding:7px 14px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,0.35);font-family:system-ui,sans-serif;';
    badge.onclick=function(){
      window.__matrixZhActive=false;
      if(window.__matrixZhObs){window.__matrixZhObs.disconnect();window.__matrixZhObs=null;}
      document.querySelectorAll('[data-mx-orig]').forEach(function(el){
        if(el.childNodes.length===1&&el.childNodes[0].nodeType===3){
          el.childNodes[0].nodeValue=el.getAttribute('data-mx-orig');
        }
        el.removeAttribute('data-mx-orig');
      });
      badge.remove();
    };
    document.body.appendChild(badge);
  })();`

  return `javascript:${encodeURIComponent(jsCode)}`
}

/**
 * Configure Chrome's Default/Preferences & Default/Bookmarks before launch so that:
 * 1. Bookmark bar is always visible with a one-click [🌐 一键转中文 / 还原] button and [#N 环境标识].
 * 2. Chrome's native built-in page translator targets Simplified Chinese (zh-CN) while keeping network Accept-Language clean.
 * 3. Browser frame uses a distinct Emerald-Teal color theme so the user never confuses it with personal Chrome.
 */
export function customizeProfileBeforeLaunch(
  userDataDir: string,
  profile: BrowserProfile
): void {
  const defaultDir = join(userDataDir, 'Default')
  mkdirSync(defaultDir, { recursive: true })

  // 1. Update Default/Preferences non-destructively
  const prefPath = join(defaultDir, 'Preferences')
  let prefs: Record<string, unknown> = {}
  if (existsSync(prefPath)) {
    try {
      prefs = JSON.parse(readFileSync(prefPath, 'utf8'))
    } catch {
      prefs = {}
    }
  }

  // Always show bookmarks bar so [一键转中文] is 1-click away
  const bookmarkBar = (prefs.bookmark_bar as Record<string, unknown>) || {}
  bookmarkBar.show_on_all_tabs = true
  prefs.bookmark_bar = bookmarkBar

  // Enable native Chrome page translation targeting Simplified Chinese (zh-CN) even on English pages
  const translateObj = (prefs.translate as Record<string, unknown>) || {}
  translateObj.enabled = true
  prefs.translate = translateObj
  prefs.translate_recent_target = 'zh-CN'
  prefs.translate_blocked_languages = []

  // Distinct Emerald-Teal browser top frame theme (-15953784 = #0c9488 signed 32-bit ARGB)
  const autogenTheme = (prefs.autogenerated_theme as Record<string, unknown>) || {}
  if (autogenTheme.color === undefined) {
    autogenTheme.color = -15953784
    prefs.autogenerated_theme = autogenTheme
  }

  // Mark last exit as clean so a forced/closed session never shows the "Chrome didn't shut down correctly" bubble
  const profileExit = (prefs.profile as Record<string, unknown>) || {}
  profileExit.exit_type = 'Normal'
  profileExit.exited_cleanly = true
  prefs.profile = profileExit

  // Set custom profile name in Chrome header
  const profileInfo = (prefs.profile as Record<string, unknown>) || {}
  profileInfo.name = `#${profile.serialNumber} ${profile.name}`
  prefs.profile = profileInfo

  try {
    writeFileSync(prefPath, JSON.stringify(prefs), 'utf8')
  } catch {
    // ignore if browser currently holds lock
  }

  // 2. Inject or update Matrix helper buttons at the front of Default/Bookmarks
  const bookmarksPath = join(defaultDir, 'Bookmarks')
  let bmDoc: {
    roots?: {
      bookmark_bar?: {
        children?: Array<Record<string, unknown>>
        id?: string
        name?: string
        type?: string
      }
      other?: Record<string, unknown>
      synced?: Record<string, unknown>
    }
    version?: number
  } = {
    roots: {
      bookmark_bar: { children: [], id: '1', name: '书签栏', type: 'folder' },
      other: { children: [], id: '2', name: '其他书签', type: 'folder' },
      synced: { children: [], id: '3', name: '移动设备书签', type: 'folder' }
    },
    version: 1
  }

  if (existsSync(bookmarksPath)) {
    try {
      const parsed = JSON.parse(readFileSync(bookmarksPath, 'utf8'))
      if (parsed && parsed.roots && parsed.roots.bookmark_bar) {
        bmDoc = parsed
      }
    } catch {
      // fallback to clean structure
    }
  }

  const bar = bmDoc.roots!.bookmark_bar!
  const existingChildren = Array.isArray(bar.children) ? bar.children : []

  // Filter out old Matrix helper items so we keep them fresh without duplicating user bookmarks
  const userBookmarks = existingChildren.filter(
    (item) => !String(item.name || '').startsWith('🇨🇳') && !String(item.name || '').startsWith('🛡️')
  )

  const zhBookmarkletUrl = buildChineseTranslatorBookmarklet()
  const helperItems = [
    {
      date_added: '13370000000000000',
      id: '900001',
      name: '🇨🇳 点击转中文 / 还原',
      type: 'url',
      url: zhBookmarkletUrl
    },
    {
      date_added: '13370000000000001',
      id: '900002',
      name: `🛡️ 环境 #${profile.serialNumber} · ${profile.name} (查IP)`,
      type: 'url',
      url: 'https://ipwho.is/'
    }
  ]

  bar.children = [...helperItems, ...userBookmarks]

  try {
    writeFileSync(bookmarksPath, JSON.stringify(bmDoc, null, 2), 'utf8')
  } catch {
    // ignore
  }
}
