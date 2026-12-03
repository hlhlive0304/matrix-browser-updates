import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'
import type { BrowserProfile, ProxyCheckResult } from '@shared/types'

export interface StartPageOptions {
  userDataDir: string
  profile: BrowserProfile
  /** Proxy protocol label, e.g. "socks5" (undefined = direct connection) */
  proxyProtocol?: string
  /** IP info already verified by the main process before launch (may be absent) */
  ipInfo?: ProxyCheckResult
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Serialize data into an inline <script> safely */
function safeJson(v: unknown): string {
  return JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * Generate the per-launch environment "start page" (equivalent of AdsPower's start.adspower.net page).
 *
 * It is served as a local file:// page on purpose: the browser routes ALL http(s) traffic (even loopback)
 * through the proxy bridge, so a http://127.0.0.1 page would not be reachable, while file:// is.
 * The page shows exit IP / location, environment info and the REAL fingerprint values observed by the browser.
 *
 * Returns the file:// URL (with a per-launch token) that should be opened as a tab on every launch.
 */
export function writeStartPage(opts: StartPageOptions): string {
  const { userDataDir, profile, proxyProtocol, ipInfo } = opts
  mkdirSync(userDataDir, { recursive: true })

  const token = String(Date.now())
  const data = {
    token,
    launchedAt: new Date().toISOString(),
    serial: profile.serialNumber,
    id: profile.id,
    shortId: profile.id.slice(0, 8),
    name: profile.name,
    group: profile.groupName || '',
    platform: profile.platform || '',
    account: profile.accountUsername || '',
    notes: profile.notes || '',
    proxyType: proxyProtocol ? `${proxyProtocol.toUpperCase()} Proxy` : '本机直连（未使用代理）',
    expectedLang: profile.fingerprint.acceptLanguage || profile.fingerprint.language || '',
    expectedTimezone: profile.fingerprint.timezone || '',
    ip: {
      ip: ipInfo?.exitIp || profile.lastExitIp || '',
      country: ipInfo?.country || profile.lastCountry || '',
      city: ipInfo?.city || '',
      isp: ipInfo?.isp || ''
    }
  }

  const title = escapeHtml(`#${profile.serialNumber}`)

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%230c9488'/%3E%3Ctext x='32' y='43' font-size='30' font-family='Arial' font-weight='bold' fill='white' text-anchor='middle'%3E${profile.serialNumber}%3C/text%3E%3C/svg%3E">
<style>
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;background:#f4f7fb;color:#1f2937}
.banner{background:linear-gradient(90deg,#0b7a70,#0c9488);color:#fff;text-align:center;padding:34px 16px 28px}
.banner.warn{background:linear-gradient(90deg,#b45309,#d97706)}
.ipline{display:flex;align-items:center;justify-content:center;gap:12px}
.ip{font-size:34px;font-weight:700;letter-spacing:.5px}
.copy{background:rgba(255,255,255,.2);border:0;color:#fff;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:13px}
.copy:hover{background:rgba(255,255,255,.35)}
.loc{margin-top:8px;font-size:15px;opacity:.95}
.tip{margin-top:6px;font-size:12px;opacity:.85;min-height:16px}
.card{max-width:880px;margin:-14px auto 40px;background:#fff;border-radius:14px;box-shadow:0 8px 30px rgba(15,23,42,.08);padding:22px 26px}
.links{text-align:center;font-size:13px;color:#6b7280;margin-bottom:14px}
.links a{color:#0b7a70;margin:0 8px;text-decoration:underline}
h3{margin:18px 0 8px;padding-left:10px;border-left:3px solid #0c9488;font-size:14px;color:#374151}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:0 22px}
.row{display:flex;padding:10px 12px;font-size:13px;border-radius:4px;word-break:break-all}
.row:nth-child(4n+1),.row:nth-child(4n+2){background:#f7f8fa}
.row.full{grid-column:1/-1}
.row b{flex:0 0 96px;color:#6b7280;font-weight:400}
.row span{flex:1;color:#111827}
.ok{color:#059669!important}.bad{color:#dc2626!important}
.stale{max-width:520px;margin:90px auto;text-align:center;color:#6b7280;font-size:14px}
@media(max-width:700px){.grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<div id="stale" class="stale" style="display:none">此启动页已过期，浏览器已打开了最新的环境启动页，可直接关闭本标签页。</div>
<div id="app">
  <div class="banner" id="banner">
    <div class="ipline"><span class="ip" id="ip">检测中…</span><button class="copy" id="copy">复制</button></div>
    <div class="loc" id="loc">正在检测当前出口 IP…</div>
    <div class="tip" id="tip"></div>
  </div>
  <div class="card">
    <div class="links">查看浏览器评分：
      <a href="https://www.browserscan.net/zh" target="_blank" rel="noreferrer">BrowserScan</a>
      <a href="https://browserleaks.com/" target="_blank" rel="noreferrer">BrowserLeaks</a>
      <a href="https://www.ip2location.com/" target="_blank" rel="noreferrer">IP2Location</a>
    </div>
    <h3>账号信息</h3>
    <div class="grid" id="g1"></div>
    <h3>指纹信息（浏览器实际读取值）</h3>
    <div class="grid" id="g2"></div>
  </div>
</div>
<script>
(function(){
var D=${safeJson(data)};
var CURRENT=${safeJson(token)};
var q=new URLSearchParams(location.search);
var mine=q.get('t');
// Stale restored copy of an earlier start page: a newer one is opened on every launch
if(mine&&mine!==CURRENT){
  document.getElementById('app').style.display='none';
  document.getElementById('stale').style.display='block';
  document.title='已过期';
  try{window.close()}catch(e){}
  return;
}
function $(id){return document.getElementById(id)}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function row(k,v,cls,full){return '<div class="row'+(full?' full':'')+'"><b>'+k+'</b><span'+(cls?' class="'+cls+'"':'')+'>'+(v===''||v==null?'--':esc(v))+'</span></div>'}
function fmt(d){var p=function(n){return String(n).padStart(2,'0')};return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds())}

var ua=navigator.userAgent;
var chromeVer=(ua.match(/Chrome\\/([\\d.]+)/)||[])[1]||'';
var osName=/Windows/.test(ua)?'Windows':/Mac OS/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'未知';
var tz='';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone}catch(e){}
var langs=(navigator.languages||[navigator.language]).map(function(l,i){return i===0?l:l+';q='+(1-i*0.1).toFixed(1)}).join(',');

var state={ip:D.ip.ip,country:D.ip.country,city:D.ip.city,isp:D.ip.isp,tz:'',live:false};

function renderBanner(){
  $('ip').textContent=state.ip||'未能获取 IP';
  var parts=[state.country,state.city].filter(Boolean);
  $('loc').textContent=parts.length?parts.join(' / '):(state.ip?'':'无法连通 IP 查询服务');
  var tip='';
  if(state.live&&D.ip.ip&&state.ip&&D.ip.ip!==state.ip){tip='⚠ 实际出口 IP 与启动前检测的代理出口不一致，请确认代理是否稳定';$('banner').className='banner warn'}
  else if(state.live){tip=state.isp?('运营商：'+state.isp):''}
  else if(state.ip){tip='（启动前检测结果，正在校验实际出口…）'}
  $('tip').textContent=tip;
}
function renderTables(){
  var tzOk=!D.expectedTimezone||!tz||D.expectedTimezone===tz;
  $('g1').innerHTML=
    row('名称',D.name)+row('启动时间',fmt(new Date(D.launchedAt)))+
    row('分组',D.group||'未分组')+row('环境编号/ID',D.serial+'/'+D.shortId)+
    row('平台',D.platform)+row('账号',D.account)+
    row('代理类型',D.proxyType)+row('IP 查询渠道','ipwho.is / 代理出口检测')+
    row('备注',D.notes,'',true);
  $('g2').innerHTML=
    row('内核版本',chromeVer.split('.')[0])+row('操作系统',osName)+
    row('User Agent',ua,'',true)+
    row('语言',langs,'',true)+
    row('时区',tz+(D.expectedTimezone&&!tzOk?'（预期 '+D.expectedTimezone+'）':''),tzOk?'ok':'bad',true)+
    row('当前时间',fmt(new Date())+'（浏览器本地时区）','',true);
}
function fetchJson(url,ms){
  var c=new AbortController();var t=setTimeout(function(){c.abort()},ms);
  return fetch(url,{signal:c.signal,cache:'no-store'}).then(function(r){clearTimeout(t);return r.json()});
}
function live(){
  fetchJson('https://ipwho.is/',9000).then(function(j){
    if(!j||j.success===false)throw new Error('x');
    state.ip=j.ip;state.country=j.country||state.country;state.city=[j.region,j.city].filter(Boolean).join(' / ')||state.city;
    state.isp=(j.connection&&j.connection.isp)||'';state.live=true;renderBanner();
  }).catch(function(){
    return fetchJson('https://ipapi.co/json/',9000).then(function(j){
      if(!j||!j.ip)throw new Error('x');
      state.ip=j.ip;state.country=j.country_name||state.country;state.city=[j.region,j.city].filter(Boolean).join(' / ')||state.city;
      state.isp=j.org||'';state.live=true;renderBanner();
    });
  }).catch(function(){
    if(!state.ip){$('ip').textContent='检测失败';$('loc').textContent='无法连通 IP 查询服务，请检查代理';$('banner').className='banner warn'}
    else{$('tip').textContent='（实时校验失败，显示的是启动前检测结果）'}
  });
}
$('copy').onclick=function(){
  var v=state.ip;if(!v)return;
  var done=function(){$('copy').textContent='已复制';setTimeout(function(){$('copy').textContent='复制'},1200)};
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(v).then(done,function(){})}
};
renderBanner();renderTables();live();
setInterval(renderTables,1000);
})();
</script>
</body>
</html>
`

  const filePath = join(userDataDir, 'matrix-start.html')
  writeFileSync(filePath, html, 'utf8')
  return `${pathToFileURL(filePath).toString()}?t=${token}`
}
