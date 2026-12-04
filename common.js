/* GeroKitchen / GeroKitchen Pal 共通ロジック */
window.GeroCommon = (function() {
  function formatMinutes(totalMin) {
    const norm = ((totalMin % 1440) + 1440) % 1440;
    const h = Math.floor(norm / 60);
    const m = norm % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  function parseTimeToMinutes(str) {
    if (!str || !str.includes(":")) return 1020;
    const [h, m] = str.split(":").map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return 1020;
    return h * 60 + m;
  }

  function getStepOffset(st, fallbackIdx) {
    if (typeof st.offsetMin === "number") return st.offsetMin;
    if (typeof st.relMin === "number") return st.relMin;
    return (fallbackIdx || 0) * 5;
  }

  function getMaxOffset(item) {
    let maxOff = 0;
    (item.groups || []).forEach(g => {
      (g.steps || []).forEach((s, idx) => {
        const off = getStepOffset(s, idx);
        const tmrMin = (s.timers || []).reduce((acc, t) => acc + Math.round((t.sec || 0) / 60), 0);
        if (off + tmrMin > maxOff) maxOff = off + tmrMin;
      });
    });
    return maxOff;
  }

  function getBaseStartMinutes(item, state) {
    const spec = (typeof state.specMinutes === "number") ? state.specMinutes : 1020;
    if (state.timeSpecMode === "end") {
      return spec - getMaxOffset(item);
    }
    return spec;
  }

  function getStepAbsTime(item, st, idx, state) {
    const base = getBaseStartMinutes(item, state);
    const off = getStepOffset(st, idx);
    return formatMinutes(base + off);
  }

  function getGroupHeaderLabel(item, grp, state) {
    const base = getBaseStartMinutes(item, state);
    const cleanTitle = (grp.title || "").replace(/^\d{1,2}:\d{2}〜(?:\d{1,2}:\d{2})?[｜\|\s]*/, "");
    const steps = grp.steps || [];
    if (steps.length > 0) {
      const minOff = Math.min(...steps.map((s, i) => getStepOffset(s, i)));
      return `${formatMinutes(base + minOff)}〜 ${cleanTitle}`;
    }
    return cleanTitle;
  }

  function buildAndroidClockIntentUrl(sec, label) {
    const msg = encodeURIComponent(label || "GeroKitchen");
    return `intent:#Intent;action=android.intent.action.SET_TIMER;i.android.intent.extra.alarm.LENGTH=${sec};S.android.intent.extra.alarm.MESSAGE=${msg};B.android.intent.extra.alarm.SKIP_UI=true;end`;
  }

  function isAndroid() {
    return /Android/i.test(navigator.userAgent || "");
  }

  function parseIngLines(txt) {
    const items = [];
    txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(line => {
      const clean = line.replace(/^[0-9０-９]+[\.．、\)]\s*/, "");
      const parts = clean.split(/[\s　:：]+/);
      if (parts.length >= 2) {
        const amt = parts.pop();
        items.push({ o: items.length + 1, n: parts.join(" "), a: amt });
      } else {
        items.push({ o: items.length + 1, n: clean, a: "適量" });
      }
    });
    return items.length ? items : [{ o: 1, n: "材料", a: "適量" }];
  }

  function parseStepLines(txt, defaultDish) {
    const steps = [];
    txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach((line, idx) => {
      const clean = line.replace(/^[0-9０-９]+[\.．、\)]\s*|^・\s*/, "");
      const m = clean.match(/(\d+(?:\.\d+)?)\s*(分|秒|時間)/);
      const timers = [];
      if (m) {
        const val = parseFloat(m[1]);
        const sec = Math.round(m[2] === "時間" ? val * 3600 : m[2] === "分" ? val * 60 : val);
        timers.push({ label: `${val}${m[2]}`, sec });
      }
      const stepObj = { offsetMin: idx * 5, text: clean, timers };
      if (defaultDish) stepObj.dish = defaultDish;
      steps.push(stepObj);
    });
    if (!steps.length) {
      const fallback = { offsetMin: 0, text: "調理する", timers: [] };
      if (defaultDish) fallback.dish = defaultDish;
      steps.push(fallback);
    }
    return steps;
  }

  async function fetchGitHubJson(gh) {
    const url = `./${gh.path}?t=${Date.now()}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("不正なJSON形式");
    return data;
  }

  async function pushGitHubJson(gh, updatedList, commitMsg) {
    const { owner, repo, branch, path, token } = gh;
    if (!token) {
      throw new Error("GitHub Tokenが未設定です。「⚙ DB設定」タブでTokenを登録してください。");
    }
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
    const headers = {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json"
    };

    let sha = undefined;
    const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}&t=${Date.now()}`, { headers, cache: "no-store" });
    if (getRes.ok) {
      const info = await getRes.json();
      sha = info.sha;
    } else if (getRes.status !== 404) {
      const errObj = await getRes.json().catch(() => ({}));
      throw new Error(`取得エラー(${getRes.status}): ${errObj.message || "権限確認"}`);
    }

    const jsonText = JSON.stringify(updatedList, null, 2);
    const bytes = new TextEncoder().encode(jsonText);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64 = btoa(bin);

    const putBody = {
      message: commitMsg || "Update JSON via GeroKitchen",
      content: b64,
      branch: branch
    };
    if (sha) putBody.sha = sha;

    const putRes = await fetch(apiUrl, {
      method: "PUT",
      headers,
      body: JSON.stringify(putBody)
    });
    if (!putRes.ok) {
      const errObj = await putRes.json().catch(() => ({}));
      throw new Error(`保存エラー(${putRes.status}): ${errObj.message || "Token権限確認"}`);
    }
    return true;
  }

  /* Shared WakeLock */
  let wakeLock = null;
  async function toggleWakeLock(btnId) {
    const btn = document.getElementById(btnId || "wakeBtn");
    if (wakeLock) {
      await wakeLock.release();
      wakeLock = null;
      btn.textContent = "点灯:OFF";
      btn.classList.remove("active");
    } else if ("wakeLock" in navigator) {
      try {
        wakeLock = await navigator.wakeLock.request("screen");
        btn.textContent = "点灯:ON";
        btn.classList.add("active");
        wakeLock.addEventListener("release", () => {
          wakeLock = null;
          btn.textContent = "点灯:OFF";
          btn.classList.remove("active");
        });
      } catch (e) {}
    }
  }


  function renderDrumPickerHTML(pickerId, minutes) {
    const norm = ((minutes % 1440) + 1440) % 1440;
    const h = Math.floor(norm / 60);
    const m = norm % 60;
    const hoursHtml = Array.from({ length: 24 }, (_, i) =>
      `<div class="wheel-item ${i === h ? 'selected' : ''}" data-val="${i}">${String(i).padStart(2, "0")}</div>`
    ).join("");
    const minsHtml = Array.from({ length: 60 }, (_, i) =>
      `<div class="wheel-item ${i === m ? 'selected' : ''}" data-val="${i}">${String(i).padStart(2, "0")}</div>`
    ).join("");
    return `<div class="wheel-picker" id="${pickerId}">
      <div class="wheel-col" data-unit="h"><div class="wheel-pad"></div>${hoursHtml}<div class="wheel-pad"></div></div>
      <span class="wheel-sep">:</span>
      <div class="wheel-col" data-unit="m"><div class="wheel-pad"></div>${minsHtml}<div class="wheel-pad"></div></div>
    </div>`;
  }

  function bindDrumPicker(pickerId, minutes, onChangeMinutes) {
    const root = document.getElementById(pickerId);
    if (!root) return;
    const norm = ((minutes % 1440) + 1440) % 1440;
    let curH = Math.floor(norm / 60);
    let curM = norm % 60;
    const itemH = 22;

    const hCol = root.querySelector('.wheel-col[data-unit="h"]');
    const mCol = root.querySelector('.wheel-col[data-unit="m"]');
    if (hCol) hCol.scrollTop = curH * itemH;
    if (mCol) mCol.scrollTop = curM * itemH;

    function syncSelection(col, isHour) {
      const idx = Math.max(0, Math.min(isHour ? 23 : 59, Math.round(col.scrollTop / itemH)));
      col.querySelectorAll(".wheel-item").forEach((el, i) => {
        el.classList.toggle("selected", i === idx);
      });
      if (isHour) curH = idx; else curM = idx;
      onChangeMinutes(curH * 60 + curM);
    }

    let hTimer = null;
    let mTimer = null;
    if (hCol) {
      hCol.addEventListener("scroll", () => {
        clearTimeout(hTimer);
        hTimer = setTimeout(() => syncSelection(hCol, true), 80);
      });
      hCol.querySelectorAll(".wheel-item").forEach((el, i) => {
        el.addEventListener("click", () => {
          hCol.scrollTo({ top: i * itemH, behavior: "smooth" });
          curH = i;
          onChangeMinutes(curH * 60 + curM);
        });
      });
    }
    if (mCol) {
      mCol.addEventListener("scroll", () => {
        clearTimeout(mTimer);
        mTimer = setTimeout(() => syncSelection(mCol, false), 80);
      });
      mCol.querySelectorAll(".wheel-item").forEach((el, i) => {
        el.addEventListener("click", () => {
          mCol.scrollTo({ top: i * itemH, behavior: "smooth" });
          curM = i;
          onChangeMinutes(curH * 60 + curM);
        });
      });
    }
  }

  let swRegistration = null;
  async function initServiceWorker() {
    if (!("serviceWorker" in navigator)) return null;
    try {
      swRegistration = await navigator.serviceWorker.register("./sw.js");
      return swRegistration;
    } catch (e) {
      return null;
    }
  }

  async function requestNotificationPermission() {
    if (!("Notification" in window)) return "unsupported";
    if (Notification.permission === "granted") return "granted";
    return await Notification.requestPermission();
  }

  async function fireLocalNotification(title, body, tag) {
    try {
      if ("vibrate" in navigator) navigator.vibrate([300, 150, 300]);
    } catch (e) {}
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const reg = swRegistration || (await navigator.serviceWorker?.ready);
      if (reg && reg.showNotification) {
        await reg.showNotification(title, {
          body,
          vibrate: [300, 150, 300],
          tag: tag || "gerokitchen-timer",
          renotify: true
        });
        return;
      }
    } catch (e) {}
    try {
      new Notification(title, { body });
    } catch (e) {}
  }

  function formatDurationSec(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  return {
    formatMinutes,
    parseTimeToMinutes,
    getStepOffset,
    getMaxOffset,
    getBaseStartMinutes,
    getStepAbsTime,
    getGroupHeaderLabel,
    buildAndroidClockIntentUrl,
    parseIngLines,
    parseStepLines,
    fetchGitHubJson,
    pushGitHubJson,
    renderDrumPickerHTML,
    bindDrumPicker,
    initServiceWorker,
    requestNotificationPermission,
    fireLocalNotification,
    formatDurationSec,
    toggleWakeLock
  };
})();
