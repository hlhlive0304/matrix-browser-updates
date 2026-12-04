import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { BrowserProfile } from '@shared/types'
import { TRANSLATE_SIGNAL_TOKEN } from './page-translator'

/**
 * Full-page Neural Chinese Translator Bookmarklet:
 * 1. Instant 0ms local dictionary for high-frequency studio UI buttons;
 * 2. Full-sentence & long-paragraph neural translation across ALL websites (Microsoft, Outlook, TikTok, YouTube,
 *    Facebook, news, docs, Shadow DOM) via main-process passive CDP bridge — 100% immune to page CSP restrictions,
 *    zero Accept-Language header pollution, and 1-click lossless restore via original Text node tracking.
 */
function buildChineseTranslatorBookmarklet(): string {
  const quickDict: Record<string, string> = {
    'TikTok Studio': 'TikTok 创作者中心',
    Upload: '上传作品',
    Home: '首页',
    Posts: '作品列表',
    Analytics: '数据分析',
    Comments: '评论管理',
    Inspiration: '创作灵感',
    Monetization: '创作者变现',
    Feedback: '意见反馈',
    Account: '账户主页',
    'Your info': '你的信息',
    Subscriptions: '订阅服务',
    Devices: '设备管理',
    Security: '安全中心',
    Privacy: '隐私设置',
    'Order history': '订单历史',
    'Payment options': '付款方式',
    'Address book': '地址簿',
    Settings: '设置',
    Dashboard: '控制面板',
    Content: '内容管理',
    Create: '创建',
    Next: '下一步',
    Back: '上一步',
    Save: '保存',
    Publish: '立即发布',
    Post: '发帖',
    Cancel: '取消',
    Confirm: '确认',
    Delete: '删除',
    Edit: '编辑',
    Close: '关闭',
    Done: '完成',
    'Sign in': '登录',
    'Sign out': '退出登录'
  }

  const dictJson = JSON.stringify(quickDict)
  const signalJson = JSON.stringify(TRANSLATE_SIGNAL_TOKEN)

  const jsCode = `(function(){
    var SIGNAL=${signalJson};
    var D=${dictJson};
    var lowerD={};
    Object.keys(D).forEach(function(k){lowerD[k.toLowerCase()]=D[k];});

    function restoreAll(){
      window.__mxZhActive=false;
      if(window.__mxZhObs){window.__mxZhObs.disconnect();window.__mxZhObs=null;}
      if(window.__mxZhTimer){clearTimeout(window.__mxZhTimer);window.__mxZhTimer=null;}
      if(Array.isArray(window.__mxTrackedList)){
        for(var i=0;i<window.__mxTrackedList.length;i++){
          var item=window.__mxTrackedList[i];
          try{item.node.nodeValue=item.orig;}catch(e){}
        }
      }
      window.__mxTrackedList=[];
      window.__mxDoneNodes=null;
      window.__mxPendingMap=null;
      document.title=document.title.split(SIGNAL).join('');
      var b=document.getElementById('__mx_zh_badge');
      if(b)b.remove();
    }

    if(window.__mxZhActive){
      restoreAll();
      return;
    }

    window.__mxZhActive=true;
    window.__mxTrackedList=[];
    window.__mxOrigMap=new WeakMap();
    window.__mxDoneNodes=new WeakSet();
    window.__mxPendingMap=new Map();
    window.__mxMemCache=window.__mxMemCache||new Map();

    var SKIP_TAGS={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEXTAREA:1,INPUT:1,CODE:1,PRE:1,SVG:1};
    var HAS_FOREIGN=/[A-Za-z\\u00C0-\\u024F\\u0400-\\u04FF\\u3040-\\u30FF\\uAC00-\\uD7AF]/;
    var IS_EMAIL=/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
    var IS_URL=/^(https?:\\/\\/|www\\.)\\S+$/i;

    function isSkippedElement(el){
      var cur=el;
      while(cur){
        if(cur.id==='__mx_zh_badge')return true;
        if(cur.tagName&&SKIP_TAGS[cur.tagName])return true;
        if(cur.isContentEditable)return true;
        cur=cur.parentElement||cur.host||null;
      }
      return false;
    }

    function updateBadge(text,bg){
      var b=document.getElementById('__mx_zh_badge');
      if(!b){
        b=document.createElement('div');
        b.id='__mx_zh_badge';
        b.onclick=restoreAll;
        document.body.appendChild(b);
      }
      b.textContent=text;
      b.style.cssText='position:fixed;right:18px;bottom:18px;z-index:2147483647;background:'+(bg||'#059669')+';color:#fff;padding:8px 15px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,0.35);font-family:system-ui,-apple-system,sans-serif;user-select:none;transition:all .2s;';
    }

    function replaceNodeText(node,raw,trimmed,translated){
      if(!translated||translated===trimmed)return;
      if(!window.__mxOrigMap.has(node)){
        window.__mxOrigMap.set(node,raw);
        window.__mxTrackedList.push({node:node,orig:raw});
      }
      var lead=(raw.match(/^\\s*/)||[''])[0];
      var trail=(raw.match(/\\s*$/)||[''])[0];
      window.__mxDoneNodes.add(node);
      node.nodeValue=lead+translated+trail;
    }

    function walkRoot(root){
      if(!root)return;
      var walker=document.createTreeWalker(root,NodeFilter.SHOW_ALL,null);
      var cur;
      while((cur=walker.nextNode())){
        if(cur.nodeType===1){
          if(cur.shadowRoot)walkRoot(cur.shadowRoot);
          continue;
        }
        if(cur.nodeType!==3)continue;
        if(window.__mxDoneNodes.has(cur))continue;
        var p=cur.parentElement;
        if(!p||isSkippedElement(p))continue;
        var raw=cur.nodeValue||'';
        var trimmed=raw.trim();
        if(!trimmed||trimmed.length<2||trimmed.length>2000)continue;
        if(!HAS_FOREIGN.test(trimmed))continue;
        if(IS_EMAIL.test(trimmed)||IS_URL.test(trimmed))continue;

        var quick=D[trimmed]||lowerD[trimmed.toLowerCase()]||window.__mxMemCache.get(trimmed);
        if(quick){
          replaceNodeText(cur,raw,trimmed,quick);
          continue;
        }

        var arr=window.__mxPendingMap.get(trimmed);
        if(!arr){
          arr=[];
          window.__mxPendingMap.set(trimmed,arr);
        }
        if(arr.indexOf(cur)===-1)arr.push(cur);
      }
    }

    function pulseMainTranslator(){
      if(!window.__mxPendingMap||window.__mxPendingMap.size===0){
        updateBadge('✓ 已转中文 · 点击还原英文','#059669');
        return;
      }
      updateBadge('正在全页智能转中文 ('+window.__mxPendingMap.size+' 处)…','#0284c7');
      if(document.title.indexOf(SIGNAL)===-1){
        document.title=SIGNAL+document.title;
        setTimeout(function(){
          document.title=document.title.split(SIGNAL).join('');
        },4500);
      }
    }

    window.__mxTakePendingTexts=function(){
      document.title=document.title.split(SIGNAL).join('');
      if(!window.__mxPendingMap)return[];
      return Array.from(window.__mxPendingMap.keys());
    };

    window.__mxApplyTranslatedMap=function(map){
      if(!window.__mxZhActive||!window.__mxPendingMap)return;
      if(map&&typeof map==='object'){
        Object.keys(map).forEach(function(src){
          var dst=map[src];
          if(!dst)return;
          window.__mxMemCache.set(src,dst);
          var nodes=window.__mxPendingMap.get(src);
          if(nodes){
            for(var i=0;i<nodes.length;i++){
              var nd=nodes[i];
              var curRaw=nd.nodeValue||'';
              replaceNodeText(nd,curRaw,src,dst);
            }
            window.__mxPendingMap.delete(src);
          }
        });
      }
      updateBadge('✓ 已全页转中文 · 点击还原英文','#059669');
    };

    walkRoot(document.body);
    pulseMainTranslator();

    window.__mxZhObs=new MutationObserver(function(){
      if(!window.__mxZhActive)return;
      if(window.__mxZhTimer)clearTimeout(window.__mxZhTimer);
      window.__mxZhTimer=setTimeout(function(){
        if(!window.__mxZhActive)return;
        var beforeSize=window.__mxPendingMap?window.__mxPendingMap.size:0;
        walkRoot(document.body);
        var afterSize=window.__mxPendingMap?window.__mxPendingMap.size:0;
        if(afterSize>beforeSize)pulseMainTranslator();
      },450);
    });
    window.__mxZhObs.observe(document.body,{childList:true,subtree:true});
  })();`

  return `javascript:${encodeURIComponent(jsCode)}`
}

/**
 * Configure Chrome's Default/Preferences & Default/Bookmarks before launch so that:
 * 1. Bookmark bar is always visible with a one-click [🇨🇳 点击转中文 / 还原] full-page neural translator button.
 * 2. Chrome's native built-in page translator targets Simplified Chinese (zh-CN) while keeping network Accept-Language clean.
 * 3. Browser frame uses a distinct Emerald-Teal color theme so the user never confuses it with personal Chrome.
 */
export function customizeProfileBeforeLaunch(
  userDataDir: string,
  profile: BrowserProfile
): void {
  const defaultDir = join(userDataDir, 'Default')
  mkdirSync(defaultDir, { recursive: true })

  const prefPath = join(defaultDir, 'Preferences')
  let prefs: Record<string, unknown> = {}
  if (existsSync(prefPath)) {
    try {
      prefs = JSON.parse(readFileSync(prefPath, 'utf8'))
    } catch {
      prefs = {}
    }
  }

  const bookmarkBar = (prefs.bookmark_bar as Record<string, unknown>) || {}
  bookmarkBar.show_on_all_tabs = true
  prefs.bookmark_bar = bookmarkBar

  const translateObj = (prefs.translate as Record<string, unknown>) || {}
  translateObj.enabled = true
  prefs.translate = translateObj
  prefs.translate_recent_target = 'zh-CN'
  prefs.translate_blocked_languages = []

  const autogenTheme = (prefs.autogenerated_theme as Record<string, unknown>) || {}
  if (autogenTheme.color === undefined) {
    autogenTheme.color = -15953784
    prefs.autogenerated_theme = autogenTheme
  }

  const profileExit = (prefs.profile as Record<string, unknown>) || {}
  profileExit.exit_type = 'Normal'
  profileExit.exited_cleanly = true
  profileExit.name = `#${profile.serialNumber} ${profile.name}`
  prefs.profile = profileExit

  try {
    writeFileSync(prefPath, JSON.stringify(prefs), 'utf8')
  } catch {
    // ignore if browser currently holds lock
  }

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

  const userBookmarks = existingChildren.filter(
    (item) =>
      !String(item.name || '').startsWith('🇨🇳') &&
      !String(item.name || '').startsWith('🛡️') &&
      !['YouTube 工作室', 'TikTok 创作者中心', 'Facebook 主页'].includes(String(item.name || ''))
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
      name: `🛡️ 环境 #${profile.serialNumber} · ${profile.name}`,
      type: 'url',
      url: 'https://ipwho.is/'
    },
    {
      date_added: '13370000000000002',
      id: '900003',
      name: 'YouTube 工作室',
      type: 'url',
      url: 'https://studio.youtube.com'
    },
    {
      date_added: '13370000000000003',
      id: '900004',
      name: 'TikTok 创作者中心',
      type: 'url',
      url: 'https://www.tiktok.com/tiktokstudio'
    },
    {
      date_added: '13370000000000004',
      id: '900005',
      name: 'Facebook 主页',
      type: 'url',
      url: 'https://www.facebook.com'
    }
  ]

  bar.children = [...helperItems, ...userBookmarks]

  try {
    writeFileSync(bookmarksPath, JSON.stringify(bmDoc, null, 2), 'utf8')
  } catch {
    // ignore
  }
}
