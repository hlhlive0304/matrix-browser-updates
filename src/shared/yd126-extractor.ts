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
