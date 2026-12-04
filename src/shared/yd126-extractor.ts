/**
 * Self-contained DOM extractor script executed inside the embedded `haiwai.yd126.com` <webview>
 * once the user navigates into a short-drama detail page (`/h5/next/abroad/taskDetail?id=...`).
 *
 * Uses semantic labels & media elements first (immune to CSS hash class changes):
 * 1. Reads drama title, theater, language, cover poster, and external zip/netdisk material URL;
 * 2. Automatically clicks through available platform tabs (Facebook / TikTok / YouTube / Instagram)
 *    to harvest each platform's independent attribution link, app link, promo code, and copywriting;
 * 3. Automatically clicks episode buttons (1..maxEpisodes) to capture direct MP4/M3U8 stream URLs.
 */
export function buildYd126ExtractorScript(maxEpisodes = 8): string {
  return `(async function() {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const urlObj = new URL(location.href);
    if (!urlObj.pathname.includes('taskDetail')) {
      return { ok: false, error: '请先在选剧大厅点击任意一部短剧的「去推广赚钱」进入详情页，再点一键全自动发布' };
    }

    const taskId = urlObj.searchParams.get('id') || String(Date.now());
    const urlTitle = urlObj.searchParams.get('title') || '';

    // 1. Basic Metadata & Cover
    const titleEl = document.querySelector('div.t9h8ex1') || document.querySelector('main h1, main h2');
    const title = (titleEl ? titleEl.textContent.trim() : '') || decodeURIComponent(urlTitle) || ('ShortDrama_' + taskId);

    const theaterEl = document.querySelector('span.tvl2jw3');
    const theaterName = theaterEl ? theaterEl.textContent.trim() : '';

    const langEl = document.querySelector('div.tjo0jk2');
    const language = langEl ? langEl.textContent.trim() : '';

    const coverImg = document.querySelector('img.c9e1xlf') || document.querySelector('main img[src^="http"]');
    const coverUrl = coverImg ? coverImg.getAttribute('src') || '' : '';

    // Check external material link (e.g. DramaBox .zip or Feishu/Baidu link under "推广素材")
    let externalMaterialUrl = '';
    const allSpans = Array.from(document.querySelectorAll('span, div'));
    for (const el of allSpans) {
      if (el.childElementCount === 0 && el.textContent.trim() === '推广素材' && el.parentElement) {
        const siblingUrls = Array.from(el.parentElement.querySelectorAll('div, span, a'))
          .map(x => (x.textContent || '').trim())
          .filter(t => /^https?:\\/\\//i.test(t));
        if (siblingUrls.length > 0) {
          externalMaterialUrl = siblingUrls[0];
          break;
        }
      }
    }

    // Read synopsis if available
    let synopsis = '';
    for (const el of allSpans) {
      const txt = (el.textContent || '').trim();
      if ((txt === '剧情简介' || txt === '简介') && el.parentElement) {
        const full = (el.parentElement.textContent || '').replace(txt, '').replace(/复制/g, '').trim();
        if (full.length > 10) {
          synopsis = full;
          break;
        }
      }
    }

    // Helper: read current spread cards on the right panel
    const readCurrentSpreadCards = () => {
      const res = { dramaLink: '', appLink: '', promoCode: '', promoCopywriting: '' };
      const titleLabels = ['短剧推广链接', 'APP推广链接', '推广文案', '推广口令'];

      const leafNodes = Array.from(document.querySelectorAll('main span, main div')).filter(
        el => el.childElementCount === 0 && titleLabels.includes((el.textContent || '').trim())
      );

      for (const labelNode of leafNodes) {
        const label = (labelNode.textContent || '').trim();
        // Walk up to find the card container (usually 2-3 levels up)
        let card = labelNode.parentElement;
        while (card && card.tagName !== 'MAIN') {
          const text = (card.innerText || '').trim();
          if (text.length > label.length + 4) {
            const otherLabelsCount = titleLabels.filter(t => t !== label && text.includes(t)).length;
            if (otherLabelsCount === 0) break;
          }
          card = card.parentElement;
        }
        if (!card) continue;

        if (label === '短剧推广链接' || label === 'APP推广链接') {
          const urlMatch = (card.innerText || '').match(/https?:\\/\\/[^\\s"'<>]+/i);
          if (urlMatch) {
            if (label === '短剧推广链接') res.dramaLink = urlMatch[0].trim();
            else res.appLink = urlMatch[0].trim();
          }
        } else if (label === '推广口令') {
          const lines = (card.innerText || '')
            .split(/\\r?\\n/)
            .map(s => s.trim())
            .filter(s => s && s !== '推广口令' && s !== '复制' && !s.includes('唯一口令') && !s.includes('当前创作者'));
          if (lines.length > 0) {
            res.promoCode = lines[0];
          }
        } else if (label === '推广文案') {
          const lines = (card.innerText || '')
            .split(/\\r?\\n/)
            .filter(s => {
              const t = s.trim();
              return t && t !== '推广文案' && t !== '复制' && !t.startsWith('可将文案复制');
            });
          res.promoCopywriting = lines.join('\\n').trim();
        }
      }
      return res;
    };

    // 2. Iterate through platform tabs (Facebook / TikTok / YouTube / Instagram)
    const spreadByPlatform = {};
    const platformMap = {
      facebook: 'facebook',
      tiktok: 'tiktok',
      youtube: 'youtube',
      instagram: 'instagram'
    };

    const tabCandidates = Array.from(document.querySelectorAll('div.prguaqh > div, main div, main button')).filter(el => {
      if (el.childElementCount > 4) return false;
      const txt = (el.textContent || '').trim().toLowerCase();
      return platformMap[txt] !== undefined && el.offsetWidth > 30 && el.offsetHeight > 18 && el.offsetHeight < 80;
    });

    // Deduplicate tabs by platform key (pick innermost clickable tab item)
    const uniqueTabs = new Map();
    for (const el of tabCandidates) {
      const key = (el.textContent || '').trim().toLowerCase();
      if (platformMap[key]) uniqueTabs.set(key, el);
    }

    if (uniqueTabs.size > 0) {
      for (const [pKey, tabEl] of uniqueTabs.entries()) {
        try {
          tabEl.click();
          await sleep(950);
          const mat = readCurrentSpreadCards();
          if (mat.dramaLink || mat.promoCode || mat.promoCopywriting) {
            spreadByPlatform[pKey] = { platform: pKey, ...mat };
          }
        } catch (e) {}
      }
    } else {
      const fallbackMat = readCurrentSpreadCards();
      if (fallbackMat.dramaLink || fallbackMat.promoCode || fallbackMat.promoCopywriting) {
        spreadByPlatform.tiktok = { platform: 'tiktok', ...fallbackMat };
        spreadByPlatform.facebook = { platform: 'facebook', ...fallbackMat };
        spreadByPlatform.youtube = { platform: 'youtube', ...fallbackMat };
      }
    }

    // 3. Collect Episode Video URLs (1 .. maxEpisodes)
    const episodeVideoUrls = [];
    const getVideoSrc = () => {
      const v = document.querySelector('video');
      if (!v) return '';
      try { v.pause(); } catch (e) {}
      return v.currentSrc || v.getAttribute('src') || '';
    };

    // Locate numeric episode buttons ("1", "2", "3"...)
    const epButtons = Array.from(document.querySelectorAll('div.e15fqbuk > div, main div, main button, main span'))
      .filter(el => {
        if (el.childElementCount > 0) return false;
        const t = (el.textContent || '').trim();
        if (!/^\\d{1,3}$/.test(t)) return false;
        const rect = el.getBoundingClientRect();
        return rect.width >= 20 && rect.width <= 120 && rect.height >= 20 && rect.height <= 80;
      })
      .sort((a, b) => Number(a.textContent.trim()) - Number(b.textContent.trim()));

    // Deduplicate by episode number
    const epMap = new Map();
    for (const btn of epButtons) {
      const num = Number(btn.textContent.trim());
      if (num >= 1 && !epMap.has(num)) epMap.set(num, btn);
    }

    if (epMap.size > 0) {
      const nums = Array.from(epMap.keys()).sort((a, b) => a - b).slice(0, ${maxEpisodes});
      let prevSrc = '';
      for (const epNum of nums) {
        const btn = epMap.get(epNum);
        btn.click();
        let captured = '';
        for (let w = 0; w < 12; w++) {
          await sleep(260);
          const cur = getVideoSrc();
          if (cur && /^https?:\\/\\//i.test(cur) && (cur !== prevSrc || epNum === nums[0])) {
            captured = cur;
            break;
          }
        }
        if (!captured) {
          const fallbackCur = getVideoSrc();
          if (fallbackCur && /^https?:\\/\\//i.test(fallbackCur)) captured = fallbackCur;
        }
        if (captured) {
          prevSrc = captured;
          if (!episodeVideoUrls.some(x => x.url === captured)) {
            episodeVideoUrls.push({ episode: epNum, url: captured });
          }
        }
      }
    } else {
      const singleSrc = getVideoSrc();
      if (singleSrc && /^https?:\\/\\//i.test(singleSrc)) {
        episodeVideoUrls.push({ episode: 1, url: singleSrc });
      }
    }

    return {
      ok: true,
      drama: {
        taskId,
        title,
        theaterName,
        language,
        synopsis,
        coverUrl,
        externalMaterialUrl,
        episodeVideoUrls,
        spreadByPlatform,
        sourcePageUrl: location.href
      }
    };
  })();`
}

/**
 * Inject or clear live high-commission drama filter inside `haiwai.yd126.com/h5/next/abroad/home`.
 * - Hides all drama cards whose `分佣比例` is below `minRate` (e.g., 60%);
 * - Highlights matching cards (>= minRate) with a gold badge;
 * - If current page has 0 matching cards, automatically switches to high-commission theaters
 *   (e.g., DreameShort / KalosTV at 64.8%) or scans pages, and renders a quick theater switcher bar!
 */
export function buildCommissionFilterScript(minRate: number | null): string {
  if (minRate === null || minRate <= 0) {
    return `(function() {
      window.__mxMinCommission = 0;
      if (window.__mxCommObs) {
        window.__mxCommObs.disconnect();
        window.__mxCommObs = null;
      }
      const bar = document.getElementById('__mx_comm_bar');
      if (bar) bar.remove();
      document.querySelectorAll('[data-mx-card-hidden]').forEach(el => {
        el.style.display = '';
        el.removeAttribute('data-mx-card-hidden');
      });
      document.querySelectorAll('[data-mx-card-matched]').forEach(el => {
        el.style.outline = '';
        el.style.boxShadow = '';
        el.removeAttribute('data-mx-card-matched');
      });
      return { ok: true, cleared: true };
    })();`
  }

  return `(async function() {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const MIN_RATE = ${Number(minRate)};
    window.__mxMinCommission = MIN_RATE;

    // Ensure user is on the hall home page first
    if (!location.pathname.includes('/abroad/home')) {
      location.href = 'https://haiwai.yd126.com/h5/next/abroad/home';
      return { ok: true, redirecting: true, matched: 0, scanned: 0 };
    }

    function findDramaCards() {
      const byClass = Array.from(document.querySelectorAll('div.lswqcl8'));
      if (byClass.length > 0) return byClass;
      // Semantic fallback: find cards containing both "分佣比例" and "去推广赚钱"
      const btns = Array.from(document.querySelectorAll('main div, main button')).filter(
        el => el.childElementCount === 0 && (el.textContent || '').trim() === '去推广赚钱'
      );
      const cards = [];
      for (const b of btns) {
        let cur = b.parentElement;
        while (cur && cur.tagName !== 'MAIN') {
          if ((cur.innerText || '').includes('分佣比例')) {
            cards.push(cur);
            break;
          }
          cur = cur.parentElement;
        }
      }
      return Array.from(new Set(cards));
    }

    function parseCardRate(card) {
      const m = (card.innerText || '').match(/分佣比例[：:\\s]*([\\d.]+)\\s*%/);
      return m ? parseFloat(m[1]) : 0;
    }

    function applyFilterOnce() {
      const cards = findDramaCards();
      let matched = 0;
      let maxSeen = 0;

      for (const card of cards) {
        const rate = parseCardRate(card);
        if (rate > maxSeen) maxSeen = rate;

        if (window.__mxMinCommission > 0 && rate < window.__mxMinCommission) {
          card.style.display = 'none';
          card.setAttribute('data-mx-card-hidden', '1');
          card.removeAttribute('data-mx-card-matched');
        } else {
          card.style.display = '';
          card.removeAttribute('data-mx-card-hidden');
          if (window.__mxMinCommission > 0 && rate >= window.__mxMinCommission) {
            matched++;
            card.setAttribute('data-mx-card-matched', '1');
            card.style.outline = '2px solid #f59e0b';
            card.style.boxShadow = '0 0 18px rgba(245, 158, 11, 0.28)';
            card.style.borderRadius = '12px';
            const badge = card.querySelector('div.c12fbf70');
            if (badge) {
              badge.style.background = 'linear-gradient(90deg, #d97706, #ea580c)';
              badge.style.color = '#fff';
              badge.style.fontWeight = '700';
            }
          }
        }
      }
      renderTopHelperBar(matched, cards.length, maxSeen);
      return { matched, total: cards.length, maxSeen };
    }

    function clickTheaterByName(name) {
      const candidates = Array.from(document.querySelectorAll('main span, main div')).filter(
        el => el.childElementCount === 0 && (el.textContent || '').trim().toLowerCase() === name.toLowerCase()
      );
      for (const el of candidates) {
        const clickable = el.closest('div[class]') || el;
        const rect = clickable.getBoundingClientRect();
        if (rect.top > 80 && rect.top < 560) {
          clickable.click();
          return true;
        }
      }
      return false;
    }

    function renderTopHelperBar(matched, total, maxSeen) {
      if (!window.__mxMinCommission) return;
      let bar = document.getElementById('__mx_comm_bar');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = '__mx_comm_bar';
        bar.style.cssText = 'position:sticky;top:0;z-index:9999;background:linear-gradient(90deg,#78350f,#9a3412);color:#fef3c7;padding:9px 16px;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid rgba(251,191,36,0.4);box-shadow:0 4px 16px rgba(0,0,0,0.35);font-family:system-ui,sans-serif;';
        document.body.prepend(bar);
      }

      bar.innerHTML = '';
      const left = document.createElement('div');
      left.innerHTML = '🔥 <b>高佣金筛选生效中 (≥ ' + window.__mxMinCommission + '%)</b>：当前页筛出 <b style="color:#fde047;font-size:14px">' + matched + '</b> / ' + total + ' 部短剧' + (matched === 0 && total > 0 ? '（当前剧场本页最高 ' + maxSeen + '%，请点右侧高佣剧场切换）' : '');

      const right = document.createElement('div');
      right.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';

      const highTheaters = ['DreameShort', 'KalosTV', '全部'];
      highTheaters.forEach(th => {
        const btn = document.createElement('button');
        btn.textContent = th === '全部' ? '切回全部剧场' : ('直达 ' + th + ' (高佣)');
        btn.style.cssText = 'background:rgba(254,243,199,0.18);border:1px solid rgba(253,224,71,0.45);color:#fef08a;padding:3px 9px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:600;';
        btn.onclick = async () => {
          clickTheaterByName(th);
          await sleep(900);
          applyFilterOnce();
        };
        right.appendChild(btn);
      });

      const closeBtn = document.createElement('button');
      closeBtn.textContent = '✕ 关闭筛选';
      closeBtn.style.cssText = 'background:#18181b;border:1px solid #52525b;color:#e4e4e7;padding:3px 9px;border-radius:6px;cursor:pointer;font-size:11px;margin-left:4px;';
      closeBtn.onclick = () => {
        window.__mxMinCommission = 0;
        if (window.__mxCommObs) { window.__mxCommObs.disconnect(); window.__mxCommObs = null; }
        bar.remove();
        document.querySelectorAll('[data-mx-card-hidden]').forEach(el => { el.style.display = ''; el.removeAttribute('data-mx-card-hidden'); });
        document.querySelectorAll('[data-mx-card-matched]').forEach(el => { el.style.outline = ''; el.style.boxShadow = ''; el.removeAttribute('data-mx-card-matched'); });
      };
      right.appendChild(closeBtn);

      bar.appendChild(left);
      bar.appendChild(right);
    }

    if (window.__mxCommObs) window.__mxCommObs.disconnect();
    window.__mxCommObs = new MutationObserver(() => {
      if (!window.__mxMinCommission) return;
      if (window.__mxCommTimer) clearTimeout(window.__mxCommTimer);
      window.__mxCommTimer = setTimeout(() => {
        if (window.__mxMinCommission && location.pathname.includes('/abroad/home')) {
          applyFilterOnce();
        }
      }, 250);
    });
    window.__mxCommObs.observe(document.body, { childList: true, subtree: true });

    let stats = applyFilterOnce();

    // Smart auto-jump: if current selected theater/page has 0 dramas >= minRate,
    // automatically probe known high-commission theaters (DreameShort -> KalosTV) or next pages!
    if (stats.matched === 0) {
      for (const candidateTheater of ['DreameShort', 'KalosTV']) {
        if (clickTheaterByName(candidateTheater)) {
          await sleep(1100);
          stats = applyFilterOnce();
          if (stats.matched > 0) {
            return { ok: true, autoSwitchedTheater: candidateTheater, ...stats };
          }
        }
      }
      // Also try scanning up to 3 pagination pages if still 0
      for (let p = 0; p < 3 && stats.matched === 0; p++) {
        const nextBtn = document.querySelector('.ant-pagination-next button:not([disabled])');
        if (!nextBtn) break;
        nextBtn.click();
        await sleep(1000);
        stats = applyFilterOnce();
      }
    }

    return { ok: true, ...stats };
  })();`
}
