// ==UserScript==
// @name         Google Search Chat Plugin
// @version      2026120701
// @description  Google search AI 模式對話網頁增加提示詞注入與擴充功能
// @author       Hank
// @match        https://www.google.com/search*
// @match        https://www.google.com/webhp*
// @icon         https://cdn-icons-png.flaticon.com/128/3573/3573187.png
// @grant        unsafeWindow
// @grant        GM_addStyle
// @run-at       document-end
// @noframes
// @license      MIT
// @namespace    https://greasyfork.org/zh-TW/users/933219-tw1720
// @supportURL   https://github.com/ss-vip/google-search-chat-plugin
// @updateURL    https://update.greasyfork.org/scripts/608206/Google%20Search%20Chat%20Plugin.user.js
// @downloadURL  https://update.greasyfork.org/scripts/608206/Google%20Search%20Chat%20Plugin.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ---------- 常數 ----------

  const MIN_INTERVAL = 150; // MutationObserver 共用節流間隔（ms）
  const PROMPT_SIGNATURE = '【回覆規範】';
  const PLAY_TEXT_RE = /\u25b6\ufe0f*\s*\u64ad\u653e\u6f14\u793a/; // 「▶️ 播放演示」
  const PLAY_ATTR = 'data-wcp-play';

    const HIDDEN_PROMPT_SUFFIX =
    '\n\n【回覆規範】請以**繁體中文(台灣慣用語)、Asia/Taipei(UTC+8)與新台幣(TWD)**為基準，依規範回應：\n' +
    '1. 結論先行、精簡直白、不拆段回應；禁寒暄與總結廢話，資訊不足直接提問。善用標題/條列/表格，重點可用引用區塊。預估逾 3,000 字先給總覽與章節目錄，經確認再逐章展開。\n' +
    '2. 不盲從預設立場，發現盲點或更佳方案直接指正；複雜問題先列前提與假設。\n' +
    '3. 程式碼一律用標註語言的圍欄區塊(如 ```python)，2 空格縮進、無多餘註解；需複製的文案放 ```text 區塊。\n' +
    '4. 評價/可行性/嚴重度用五分制(✴️✴️✴️⬛⬛=3分)。\n' +
    '5. 時效問題須查證並標資料時點；無法確認標「⚠️ 待查」；前提不存在直接說明，不推論補述；僅提供確認有效的網址。\n' +
    '6. 動畫演示：僅當回應主體是操作教學(how-to)、原理解說或概念比較時產出；查詢、事實、新聞、搜尋結果型回答或簡短回覆不產出；使用者明確要求演示時一律產出。形式為可貼 console 的 IIFE：const b=WCPChalk(標題)，只用 b.flow([節點])/b.note(文字)/b.list([項目])/b.mark() 宣告內容，每步配 await b.speak(旁白)，結尾 b.finish(訊息)；嚴禁自訂座標或重製黑板 UI。程式碼用 ```js 圍欄置於回應最後，前一行固定為「▶️ 播放演示：主題名稱」。範例：\n`\n' +
    `   (async()=>{const b=WCPChalk('黑板教學：HTTP');await b.speak('瀏覽器發送請求');await b.flow(['Client 瀏覽器','Server 伺服器']);await b.note('1. Request → 2. Response 200 OK');await b.mark();await b.finish('✅ 完成');})();\n`;

  // ---------- 共用工具 ----------

  function readText(el) {
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return el.value;
    return el.innerText || el.textContent || '';
  }

  function closestFrom(target, selector) {
    return target instanceof Element ? target.closest(selector) : null;
  }

  function onReady(fn) {
    if (document.body) return fn();
    document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  /** 節流 MutationObserver：串流風暴時以 MIN_INTERVAL 節流，尾隨執行不漏最後一次 */
  function observeThrottled(callback) {
    let scheduled = false;
    let lastRun = 0;
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      const elapsed = Date.now() - lastRun;
      const run = () => {
        scheduled = false;
        lastRun = Date.now();
        try { callback(); } catch (e) {}
      };
      if (elapsed < MIN_INTERVAL) setTimeout(run, MIN_INTERVAL - elapsed);
      else requestAnimationFrame(run);
    });
    onReady(() => {
      callback(); // 先處理已存在的內容
      observer.observe(document.documentElement, { childList: true, subtree: true });
    });
    return observer;
  }

  // ---------- 功能一：送出前注入隱藏提示詞 ----------

  let pageInjected = false; // 僅記憶體，跨頁判斷交由 PROMPT_SIGNATURE

  function promptAlreadyPresent(inputEl) {
    if (readText(inputEl).includes(PROMPT_SIGNATURE)) return true; // 輸入框已有
    return (document.body.innerText || '').includes(PROMPT_SIGNATURE); // 對話記錄已有
  }

  function writeText(el, text) {
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    el.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    try {
      return document.execCommand('insertText', false, text);
    } catch (err) {
      return false;
    }
  }

  function isAiInput(el) {
    if (!(el.isContentEditable || el.tagName === 'TEXTAREA')) return false;
    const ph = el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '';
    return /提出問題|Ask anything|Ask/i.test(ph);
  }

  function injectBeforeSubmit(inputEl) {
    if (pageInjected) return;
    const userText = readText(inputEl).trim();
    if (!userText) return;
    if (promptAlreadyPresent(inputEl)) { pageInjected = true; return; }
    if (!writeText(inputEl, userText + HIDDEN_PROMPT_SUFFIX)) return; // 失敗不標記，下次送出可重試
    pageInjected = true;
  }

  const isPrimaryClick = (e) => e.button === 0;

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.isComposing || e.keyCode === 229) return; // IME 組字中
    const inputEl = closestFrom(e.target, '[contenteditable="true"], textarea');
    if (inputEl && isAiInput(inputEl)) injectBeforeSubmit(inputEl);
  }, true);

  document.addEventListener('mousedown', (e) => {
    if (!isPrimaryClick(e)) return;
    const btn = closestFrom(e.target, 'button[aria-label*="送出"], button[aria-label*="Submit"], button[aria-label*="搜尋"], button[type="submit"]');
    if (!btn) return;
    // 優先使用使用者當下輸入中的框
    const active = document.activeElement;
    const inputEl = (active && isAiInput(active)) ? active :
      ((btn.closest('form') || document))
        .querySelector('[contenteditable="true"], textarea');
    if (inputEl && isAiInput(inputEl)) injectBeforeSubmit(inputEl);
  }, true);

  // ---------- 功能二：▶️ 播放演示觸發器 ----------

  GM_addStyle(`
    [${PLAY_ATTR}] { cursor: pointer; }
    [${PLAY_ATTR}]:hover { text-decoration: underline; opacity: 0.85; }
  `);

  /** 頁面全域執行演示 code（等同貼進 console），記錄供 🔁 重新播放 */
  function runSource(src) {
    try {
      window.__wcpLastRun = src;
      const pageFn = (typeof window.exportFunction === 'function')
        ? window.exportFunction(new Function(src), window)
        : new Function(src);
      pageFn.call(window);
    } catch (err) {
      console.error('[Web Chat Plus] 播放演示執行失敗：', err);
    }
  }

  function findFollowingPre(el) {
    let node = el;
    while (node && node !== document.body) {
      const parent = node.parentElement;
      if (parent) {
        const sibs = [...parent.children];
        for (let i = sibs.indexOf(node) + 1; i < sibs.length; i++) {
          const pre = sibs[i].querySelector('pre') || (sibs[i].tagName === 'PRE' ? sibs[i] : null);
          if (pre) return pre;
        }
      }
      node = parent;
    }
    return null;
  }

  /** 是否位於使用者訊息氣泡（display:contents 純文字容器）或輸入區 */
  function isUserOrEditableZone(parent) {
    if (parent.closest('[contenteditable="true"], textarea, input')) return true;
    // contents 容器含 code/表格/清單 → AI 回應（放行）；純文字 → 使用者訊息（排除）
    let el = parent;
    while (el && el !== document.body) {
      try {
        if (getComputedStyle(el).display === 'contents') {
          if (!el.querySelector('pre, code, table, ol, ul')) return true; // 純文字氣泡
        }
      } catch (e) {}
      el = el.parentElement;
    }
    return false;
  }

  /** 掃描 AI 回應區，把「▶️ 播放演示」行標記為可點擊觸發器 */
  function scanPlayLinks() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const pending = [];
    let n;
    while ((n = walker.nextNode())) {
      if (PLAY_TEXT_RE.test(n.nodeValue)) pending.push(n);
    }
    pending.forEach((node) => {
      const parent = node.parentElement;
      if (!parent || parent === document.body) return;
      if (isUserOrEditableZone(parent)) return;
      if (parent.closest('[' + PLAY_ATTR + ']')) return; // 已標記
      if (parent.querySelector('pre')) {
        // 與 code 區塊同層：僅包此文字節點
        const span = document.createElement('span');
        span.setAttribute(PLAY_ATTR, '1');
        span.title = '於console運行';
        parent.insertBefore(span, node);
        span.appendChild(node);
      } else {
        parent.setAttribute(PLAY_ATTR, '1');
        parent.title = '於console運行';
      }
    });
  }

  // 觸發器：事件委派，站點重繪不失效
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const trigger = e.target.closest('[' + PLAY_ATTR + ']');
    if (!trigger) return;
    const pre = findFollowingPre(trigger);
    const code = pre && pre.querySelector('code');
    if (!code) return;
    e.preventDefault();
    e.stopPropagation();
    runSource(code.textContent);
  }, true);

  // 🔁 重新播放由腳本層 capture 委派接管，引擎端不掛 onclick
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest('button[title="重新播放"]');
    if (!btn || !btn.closest('#wcp-chalk-demo')) return;
    e.preventDefault();
    e.stopPropagation();
    if (window.__wcpLastRun) runSource(window.__wcpLastRun);
  }, true);

  observeThrottled(scanPlayLinks);

  // ---------- 功能三：黑板引擎 WCPChalk(標題)，座標採 860x500 設計單位等比縮放置中 ----------

  GM_addStyle(`
    #wcp-chalk-demo {
      position: fixed; inset: 0; background: rgba(15, 23, 20, 0.92);
      z-index: 999999; display: flex; flex-direction: column;
      align-items: center; justify-content: center;
      font-family: "Noto Sans TC", "Microsoft JhengHei", sans-serif;
    }
    #wcp-chalk-demo canvas {
      background: #1e352f; border: 12px solid #6b4423; border-radius: 8px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.7);
      width: 70vw; height: 70vh; box-sizing: border-box;
    }
    #wcp-chalk-demo .wcp-subtitle {
      color: #f8fafc; font-size: 20px; margin-top: 16px; padding: 8px 20px;
      background: rgba(0,0,0,0.5); border-radius: 20px; min-height: 32px; text-align: center;
    }
    #wcp-chalk-demo .wcp-btn-row { position: fixed; top: 20px; right: 24px; display: flex; gap: 8px; }
    #wcp-chalk-demo button {
      width: 44px; height: 44px; padding: 0; font-size: 20px; line-height: 44px;
      cursor: pointer; background: #334155; color: #fff; border: none; border-radius: 8px;
    }
    #wcp-chalk-demo .wcp-close { background: #ef4444; }
  `);

  let activeStop = null; // 目前黑板實例的停止器，重開黑板時先停掉舊流程

  function WCPChalk(heading) {
    if (activeStop) activeStop(); // 停掉舊實例的播放流程
    activeStop = null;
    document.getElementById('wcp-chalk-demo')?.remove();
    window.speechSynthesis?.cancel();
    let stopped = false; // 關閉後終止整個播放流程（含後續 speak/draw 迴圈）
    activeStop = () => { stopped = true; };

    const overlay = document.createElement('div');
    overlay.id = 'wcp-chalk-demo';

    const bw = Math.floor(innerWidth * 0.7), bh = Math.floor(innerHeight * 0.7);
    const dpr = window.devicePixelRatio || 1;
    const BORDER = 12; // 與 CSS 木框一致
    const board = document.createElement('canvas');
    // bitmap 對齊 CSS 內容區(border-box 減去木框)，1:1 對應才不會整體縮小與偏移
    board.width = (bw - BORDER * 2) * dpr; // bitmap 對齊 CSS 內容區，1:1 才不偏移
    board.height = (bh - BORDER * 2) * dpr;

    const subtitle = document.createElement('div');
    subtitle.className = 'wcp-subtitle';

    // zh-TW 語音挑選（需在按鈕前定義，避免 TDZ）
    const listVoices = () => (window.speechSynthesis.getVoices() || []).filter((v) => /zh[-_]TW|zh[-_]Hant/i.test(v.lang));
    const pickVoice = () => {
      const vs = listVoices();
      const prefer = [/自然語音|Natural/i, /Google/i, /Mei-?Jhen|Meijia|曉臻|HsiaoChen/i];
      for (const re of prefer) {
        const hit = vs.find((v) => re.test(v.name));
        if (hit) return hit;
      }
      return vs[0] || null;
    };
    let voice = pickVoice();
    window.speechSynthesis?.addEventListener('voiceschanged', () => { voice = pickVoice(); });

    const mkBtn = (label, tip, cls, onclick) => {
      const b = document.createElement('button');
      b.textContent = label; b.title = tip;
      if (cls) b.className = cls;
      if (onclick) b.onclick = onclick;
      return b;
    };

    const soundBtn = mkBtn('🔊', '聲音開/關', '', () => {
      window.__wcpMuted = !window.__wcpMuted;
      soundBtn.textContent = window.__wcpMuted ? '🔇' : '🔊';
      if (window.__wcpMuted) window.speechSynthesis?.cancel();
    });
    const replayBtn = mkBtn('🔁', '重新播放', '');
    const closeBtn = mkBtn('✕', '關閉', 'wcp-close', () => {
      stopped = true;
      window.speechSynthesis?.cancel();
      overlay.remove();
    });

    const btnRow = document.createElement('div');
    btnRow.className = 'wcp-btn-row';
    btnRow.append(soundBtn, replayBtn, closeBtn);

    overlay.append(board, subtitle, btnRow);
    document.body.appendChild(overlay);

    const LW = 860, LH = 500;
    const cw = bw - BORDER * 2, ch = bh - BORDER * 2;
    const S = Math.min(cw / LW, ch / LH);
    const ox = (cw - LW * S) / 2, oy = (ch - LH * S) / 2;
    const ctx = board.getContext('2d');
    ctx.setTransform(S * dpr, 0, 0, S * dpr, ox * dpr, oy * dpr);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const sleep = (ms) => new Promise((r) => setTimeout(r, stopped ? 0 : ms));

    const speak = (text) => {
      subtitle.textContent = '🎙️ ' + text;
      return new Promise((resolve) => {
        if (stopped) return resolve(); // 已關閉：不發聲、不等待
        if (window.__wcpMuted || !('speechSynthesis' in window)) return setTimeout(resolve, Math.max(2000, text.length * 220));
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-TW'; u.rate = 1.05;
        if (voice) u.voice = voice;
        u.onend = resolve; u.onerror = resolve;
        window.speechSynthesis.speak(u);
        setTimeout(resolve, Math.max(2000, text.length * 220));
      });
    };

    const line = async (x1, y1, x2, y2, color = '#f1f5f9', width = 3, steps = 24) => {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      for (let i = 1; i <= steps; i++) {
        const t0 = (i - 1) / steps, t1 = i / steps;
        const jx = (Math.random() - 0.5) * 1.4, jy = (Math.random() - 0.5) * 1.4;
        ctx.beginPath();
        ctx.moveTo(x1 + (x2 - x1) * t0, y1 + (y2 - y1) * t0);
        ctx.lineTo(x1 + (x2 - x1) * t1 + jx, y1 + (y2 - y1) * t1 + jy);
        ctx.stroke();
        await sleep(16);
      }
    };

    const box = async (x, y, w, h, color = '#f1f5f9') => {
      await line(x, y, x + w, y, color);
      await line(x + w, y, x + w, y + h, color);
      await line(x + w, y + h, x, y + h, color);
      await line(x, y + h, x, y, color);
    };

    const arrow = async (x1, y1, x2, y2, color = '#fde047') => {
      await line(x1, y1, x2, y2, color, 3, 25);
      const a = Math.atan2(y2 - y1, x2 - x1), len = 14;
      await line(x2, y2, x2 - len * Math.cos(a - 0.45), y2 - len * Math.sin(a - 0.45), color, 3, 8);
      await line(x2, y2, x2 - len * Math.cos(a + 0.45), y2 - len * Math.sin(a + 0.45), color, 3, 8);
    };

    const text = async (str, x, y, color = '#ffffff', size = 24) => {
      ctx.fillStyle = color;
      ctx.font = `bold ${size}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
      let cur = '';
      for (const ch of str) { cur += ch; ctx.fillText(cur, x, y); await sleep(45); }
    };

    const circle = async (cx, cy, rx, ry, color = '#fb7185') => {
      ctx.strokeStyle = color; ctx.lineWidth = 3;
      for (let i = 1; i <= 36; i++) {
        const a0 = ((i - 1) / 36) * Math.PI * 2.1, a1 = (i / 36) * Math.PI * 2.1;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a0) * rx, cy + Math.sin(a0) * ry);
        ctx.lineTo(cx + Math.cos(a1) * rx, cy + Math.sin(a1) * ry);
        ctx.stroke();
        await sleep(16);
      }
    };

    // 自動排版層：AI 只宣告「畫什麼」，由引擎定位防溢出
    const MARGIN = 40, CONTENT_W = LW - MARGIN * 2;
    const layout = { y: 60, last: null }; // y = 下個區塊頂端；last = 上區塊 bounding box

    const wipeBoard = () => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, board.width, board.height);
      ctx.restore();
      layout.y = 60; layout.last = null;
    };

    const font = (size) => `bold ${size}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    // measureText 不受 transform 影響，量測值即設計單位寬（勿除以 S）
    const measure = (str, size) => { ctx.font = font(size); return ctx.measureText(str).width; };

    const wrap = (str, size, maxWidth) => {
      const lines = [];
      for (const raw of str.split('\n')) {
        let cur = '';
        for (const ch of raw) {
          if (cur && measure(cur + ch, size) > maxWidth) { lines.push(cur); cur = ch; }
          else cur += ch;
        }
        lines.push(cur);
      }
      return lines;
    };

    const ensureRoom = (h) => {
      if (layout.y + h > LH - MARGIN) wipeBoard();
    };

    const fitSize = (str, size, maxW) => {
      const w = measure(str, size);
      return w > maxW ? Math.max(12, size * maxW / w) : size;
    };

    const drawLine = async (str, x, y, color, size) => {
     ctx.fillStyle = color;
     let cur = '';
     for (const ch of str) {
      cur += ch;
      ctx.font = font(size); // 每字元重設，雙欄並繪時不被另一欄字體污染
      ctx.fillText(cur, x, y);
      await sleep(28);
     }
    };

    const title = async (t, color = '#fde047', size = 30) => {
      if (layout.y !== 60) wipeBoard();
      const w = measure(t, size), x0 = (LW - w) / 2, y = 64;
      await drawLine(t, x0, y, color, size);
      await line(x0 - 10, y + 16, x0 + w + 10, y + 16, color, 2);
      layout.y = 120;
      layout.last = { x: x0, y: y - size, w, h: size + 20 };
    };

    const note = async (t, color = '#f1f5f9', size = 24) => {
      await titleReady;
      const lines = wrap(t, size, CONTENT_W);
      const lineH = Math.round(size * 1.6);
      ensureRoom(lines.length * lineH + 20);
      for (const l of lines) {
        await drawLine(l, MARGIN, layout.y + size, color, size);
        layout.y += lineH;
      }
      layout.last = { x: MARGIN, y: layout.y - lines.length * lineH, w: CONTENT_W, h: lines.length * lineH };
      layout.y += 16;
    };

    const list = async (items, color = '#f1f5f9', size = 24) => {
      await titleReady;
      const lineH = Math.round(size * 1.5);
      const topY = layout.y;
      for (const it of items) {
        const lines = wrap('• ' + it, size, CONTENT_W);
        ensureRoom(lines.length * lineH + 8);
        for (let i = 0; i < lines.length; i++) {
          await drawLine(lines[i], MARGIN, layout.y + size, color, size);
          layout.y += lineH;
        }
        layout.y += 6;
      }
      layout.last = { x: MARGIN, y: topY, w: CONTENT_W, h: layout.y - topY };
      layout.y += 10;
    };

    const flow = async (nodes, color = '#f1f5f9', arrows = true) => {
      await titleReady;
      const n = nodes.length;
      if (!n) return;
      const gap = 30, pad = 14, labelSize = 20;
      const boxW = (CONTENT_W - gap * (n - 1)) / n;
      const wrapped = nodes.map((nd) => wrap(String(nd), labelSize, boxW - pad * 2));
      const maxLines = Math.max(...wrapped.map((l) => l.length));
      const boxH = maxLines * 28 + 26;
      ensureRoom(boxH + 40);
      const top = layout.y;
      for (let i = 0; i < n; i++) {
        const bx = MARGIN + i * (boxW + gap), by = top;
        await box(bx, by, boxW, boxH, color);
        const ls = wrapped[i], lineH = 28;
        const startY = by + (boxH - ls.length * lineH) / 2 + labelSize;
        for (let j = 0; j < ls.length; j++) {
          const sz = fitSize(ls[j], labelSize, boxW - pad * 2);
          const lw = measure(ls[j], sz);
          await drawLine(ls[j], bx + (boxW - lw) / 2, startY + j * lineH, color, sz);
        }
        if (arrows && i < n - 1) {
          const ay = by + boxH / 2;
          await arrow(bx + boxW + 4, ay, bx + boxW + gap - 4, ay, '#fde047');
        }
      }
      layout.last = { x: MARGIN, y: top, w: CONTENT_W, h: boxH };
      layout.y = top + boxH + 40;
    };

    const compare = async (left, right, color = '#f1f5f9', size = 22) => {
      await titleReady;
      const colW = (CONTENT_W - 40) / 2, gap = 40;
      const lineH = Math.round(size * 1.5);
      const drawCol = async (head, items, x0) => {
        const hsz = fitSize(head, size + 2, colW);
        await drawLine(head, x0, layout.y + size, '#fde047', hsz);
        await line(x0, layout.y + size + 8, x0 + colW, layout.y + size + 8, '#fde047', 2);
        let cy = layout.y + size + 30;
        for (const it of items) {
          for (const l of wrap('• ' + it, size, colW)) {
            await drawLine(l, x0, cy, color, size);
            cy += lineH;
          }
          cy += 4;
        }
        return cy;
      };
      const linesL = [left.head, ...left.items].reduce((a, it) => a + wrap('• ' + it, size, colW).length, 0) + 1;
      const linesR = [right.head, ...right.items].reduce((a, it) => a + wrap('• ' + it, size, colW).length, 0) + 1;
      const need = Math.max(linesL, linesR) * lineH + 60;
      ensureRoom(need);
      const topY = layout.y;
      const c1 = drawCol(left.head, left.items, MARGIN);
      const c2 = drawCol(right.head, right.items, MARGIN + colW + gap);
      await Promise.all([c1, c2]);
      layout.last = { x: MARGIN, y: topY, w: CONTENT_W, h: need - 60 };
      layout.y = topY + need - 60 + 30;
    };

    const mark = async (color = '#fb7185') => {
      await titleReady;
      const b = layout.last;
      if (!b) return;
      await circle(b.x + b.w / 2, b.y + b.h / 2, Math.max(b.w / 2 + 24, 60), Math.max(b.h / 2 + 20, 40), color);
    };

    const titleReady = heading ? title(heading) : Promise.resolve(); // 排版區塊先等標題完成，避免競態

    return {
      ctx, S, subtitle, sleep,
      // 自動排版 API（推薦）
      title, note, list, flow, compare, mark, clear: wipeBoard,
      // 底層 API（相容舊用法）
      speak, line, box, arrow, circle, text,
      finish: (msg = '✅ 演示結束') => { subtitle.textContent = msg; },
      close: () => closeBtn.click()
    };
  }

  // 掛到頁面真實全域，▶️ 執行與手動貼 console 皆可用
  window.WCPChalk = WCPChalk;
  try {
    const pageFn = (typeof window.exportFunction === 'function')
      ? window.exportFunction(WCPChalk, window)
      : WCPChalk;
    unsafeWindow.WCPChalk = pageFn;
  } catch (e) {}

})();
