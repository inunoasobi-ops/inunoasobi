/* GeroKitchen / GeroKitchen Pal 共通ロジック */
window.GeroCommon = (function() {
  function formatMinutes(totalMin) {
    const norm = ((totalMin % 1440) + 1440) % 1440;
    const h = Math.floor(norm / 60);
    const m = norm % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  function formatScheduleTime(totalMin, referenceMin) {
    const dayOffset = Math.floor(totalMin / 1440) - Math.floor(referenceMin / 1440);
    const clock = formatMinutes(totalMin);
    if (dayOffset === 0) return clock;
    if (dayOffset === 1) return `翌日 ${clock}`;
    if (dayOffset === -1) return `前日 ${clock}`;
    return dayOffset > 0 ? `${dayOffset}日後 ${clock}` : `${Math.abs(dayOffset)}日前 ${clock}`;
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

  function getGlobalStepIndex(item, targetStep, fallbackIdx) {
    let globalIdx = 0;
    for (const group of item.groups || []) {
      for (const step of group.steps || []) {
        if (step === targetStep) return globalIdx;
        globalIdx++;
      }
    }
    return fallbackIdx || 0;
  }

  function getStepAtGlobalIndex(item, targetIndex) {
    let globalIdx = 0;
    for (const group of item.groups || []) {
      for (const step of group.steps || []) {
        if (globalIdx === targetIndex) return step;
        globalIdx++;
      }
    }
    return null;
  }

  function getStepTimerMinutes(step, includeRepeats) {
    return (step.timers || []).reduce((total, timer) => {
      const repeatCount = includeRepeats ? Math.max(1, Math.floor(Number(timer.repeatCount) || 1)) : 1;
      return total + Math.round((timer.sec || 0) / 60) * repeatCount;
    }, 0);
  }

  function getStepDurationMinutes(step) {
    return Math.max(
      getStepTimerMinutes(step, true),
      Math.max(0, Math.floor(Number(step.durationMin) || 0))
    );
  }

  function getGroupStartIndex(item, targetGroup) {
    let globalIdx = 0;
    for (const group of item.groups || []) {
      if (group === targetGroup) return globalIdx;
      globalIdx += (group.steps || []).length;
    }
    return 0;
  }

  function getMaxOffset(item) {
    let maxOff = 0;
    let globalIdx = 0;
    (item.groups || []).forEach(g => {
      (g.steps || []).forEach(s => {
        const off = getStepOffset(s, globalIdx);
        const durationMin = getStepDurationMinutes(s);
        if (off + durationMin > maxOff) maxOff = off + durationMin;
        globalIdx++;
      });
    });
    return maxOff;
  }

  function getBaseStartMinutes(item, state) {
    const spec = (typeof state.specMinutes === "number") ? state.specMinutes : 1020;
    if (state.timeSpecMode === "end") return spec - getMaxOffset(item);
    return spec;
  }

  function getScheduleReferenceMinutes(item, state) {
    return state.timeSpecMode === "end" ? state.specMinutes : getBaseStartMinutes(item, state);
  }

  function getStepAbsMinutes(item, st, idx, state) {
    const globalIdx = getGlobalStepIndex(item, st, idx);
    const offset = getStepOffset(st, globalIdx);
    const anchor = getScheduleAnchorForStep(item, globalIdx, state);
    if (anchor) {
      if (anchor.stepIndex === globalIdx) return anchor.atMinutes;
      return anchor.atMinutes + offset - anchor.stepOffset;
    }
    return getBaseStartMinutes(item, state) + offset;
  }

  function getScheduleAnchorForStep(item, stepIndex, state) {
    const anchors = Array.isArray(state.scheduleAnchors) ? state.scheduleAnchors : [];
    return anchors.reduce((latest, anchor) => {
      if (anchor.source !== "step-completion" || anchor.itemId !== item.id || anchor.stepIndex > stepIndex) return latest;
      return !latest || anchor.stepIndex > latest.stepIndex ? anchor : latest;
    }, null);
  }

  function getClockMinutesNear(expectedMinutes, atMs) {
    const at = new Date(atMs);
    const clockMinutes = at.getHours() * 60 + at.getMinutes();
    return clockMinutes + Math.round((expectedMinutes - clockMinutes) / 1440) * 1440;
  }

  function anchorScheduleAfterStep(item, state, completedStepIndex, atMs) {
    const baseStart = getBaseStartMinutes(item, state);
    const nextStepIndex = completedStepIndex + 1;
    const nextStep = getStepAtGlobalIndex(item, nextStepIndex);
    const completedStep = getStepAtGlobalIndex(item, completedStepIndex);
    if (!nextStep && !completedStep) return false;
    const targetStep = nextStep || completedStep;
    const targetStepOffset = getStepOffset(targetStep, nextStep ? nextStepIndex : completedStepIndex);
    const expectedMinutes = nextStep
      ? baseStart + targetStepOffset
      : getStepAbsMinutes(item, completedStep, completedStepIndex, state)
        + getStepDurationMinutes(completedStep);
    const atMinutes = getClockMinutesNear(expectedMinutes, atMs);
    state.timeSpecMode = "start";
    state.specMinutes = baseStart;
    const anchor = {
      source: "step-completion",
      itemId: item.id,
      stepOffset: targetStepOffset,
      stepIndex: nextStepIndex,
      atMinutes,
      completed: !nextStep,
    };
    const existingAnchors = Array.isArray(state.scheduleAnchors) ? state.scheduleAnchors : [];
    state.scheduleAnchors = existingAnchors
      .filter(existing => existing.source === "step-completion"
        && (existing.itemId !== item.id || existing.stepIndex < nextStepIndex))
      .concat(anchor);
    return true;
  }

  function clearScheduleAnchorsAfterStep(item, state, completedStepIndex) {
    const existingAnchors = Array.isArray(state.scheduleAnchors) ? state.scheduleAnchors : [];
    state.scheduleAnchors = existingAnchors.filter(anchor =>
      anchor.source === "step-completion"
      && (anchor.itemId !== item.id || anchor.stepIndex <= completedStepIndex)
    );
  }

  function getEstimatedEndMinutes(item, state) {
    const anchors = (Array.isArray(state.scheduleAnchors) ? state.scheduleAnchors : [])
      .filter(anchor => anchor.source === "step-completion" && anchor.itemId === item.id);
    const completedAnchor = anchors.find(anchor => anchor.completed);
    if (completedAnchor) return completedAnchor.atMinutes;
    if (!anchors.length) {
      return getBaseStartMinutes(item, state) + getMaxOffset(item);
    }

    let estimatedEnd = -Infinity;
    let globalIdx = 0;
    (item.groups || []).forEach(group => {
      (group.steps || []).forEach(step => {
        const stepStart = getStepAbsMinutes(item, step, globalIdx, state);
        const stepEnd = stepStart + getStepDurationMinutes(step);
        estimatedEnd = Math.max(estimatedEnd, stepEnd);
        globalIdx++;
      });
    });
    return Number.isFinite(estimatedEnd)
      ? estimatedEnd
      : getBaseStartMinutes(item, state) + getMaxOffset(item);
  }

  function getStepAbsTime(item, st, idx, state) {
    const globalIdx = getGlobalStepIndex(item, st, idx);
    const reference = getScheduleReferenceMinutes(item, state);
    return formatScheduleTime(getStepAbsMinutes(item, st, globalIdx, state), reference);
  }

  function getGroupHeaderLabel(item, grp, state) {
    const cleanTitle = (grp.title || "").replace(/^\d{1,2}:\d{2}〜(?:\d{1,2}:\d{2})?[｜\|\s]*/, "");
    const steps = grp.steps || [];
    if (steps.length > 0) {
      const groupStartIndex = getGroupStartIndex(item, grp);
      const firstStep = steps.reduce((first, step, idx) =>
        getStepOffset(step, groupStartIndex + idx) < getStepOffset(first.step, groupStartIndex + first.idx)
          ? { step, idx }
          : first,
      { step: steps[0], idx: 0 });
      const reference = getScheduleReferenceMinutes(item, state);
      return `${formatScheduleTime(getStepAbsMinutes(item, firstStep.step, groupStartIndex + firstStep.idx, state), reference)}〜 ${cleanTitle}`;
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
      const repeatMatch = clean.match(/(\d+(?:\.\d+)?)\s*(分|秒|時間)\s*[×x]\s*(\d+)\s*回?/i);
      const timers = [];
      if (m) {
        const val = parseFloat(m[1]);
        const sec = Math.round(m[2] === "時間" ? val * 3600 : m[2] === "分" ? val * 60 : val);
        const timer = { label: `${val}${m[2]}`, sec };
        if (repeatMatch) timer.repeatCount = Math.max(1, Math.floor(Number(repeatMatch[3]) || 1));
        timers.push(timer);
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

  async function copyPrompt(prompt) {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
      throw new Error("このブラウザーではコピーできません。HTTPS接続で開いてください。");
    }

    let timeoutId;
    try {
      await Promise.race([
        navigator.clipboard.writeText(prompt),
        new Promise((_, reject) => {
          timeoutId = window.setTimeout(() => reject(new Error("コピーがタイムアウトしました。")), 10000);
        })
      ]);
    } catch (error) {
      throw new Error("質問文をコピーできませんでした: " + error.message);
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  async function pushGitHubJson(gh, updatedList, commitMsg) {
    const { owner, repo, branch, path, token } = gh;
    if (!token) throw new Error("GitHub Tokenを「GitHub DB設定」で保存してください。");
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}`;
    const headers = {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json"
    };
    let sha;
    const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}&t=${Date.now()}`, { headers, cache: "no-store" });
    if (getRes.ok) {
      sha = (await getRes.json()).sha;
    } else if (getRes.status !== 404) {
      const errObj = await getRes.json().catch(() => ({}));
      throw new Error(`取得エラー(${getRes.status}): ${errObj.message || "権限確認"}`);
    }
    const bytes = new TextEncoder().encode(JSON.stringify(updatedList, null, 2));
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const putBody = {
      message: commitMsg || "Update JSON via GeroKitchen",
      content: btoa(bin),
      branch
    };
    if (sha) putBody.sha = sha;
    const putRes = await fetch(apiUrl, { method: "PUT", headers, body: JSON.stringify(putBody) });
    if (!putRes.ok) {
      const errObj = await putRes.json().catch(() => ({}));
      throw new Error(`保存エラー(${putRes.status}): ${errObj.message || "Token権限確認"}`);
    }
    return true;
  }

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
    return `<button type="button" class="time-in time-picker-trigger" id="${pickerId}" aria-label="時間を選択">${formatMinutes(minutes)}</button>`;
  }

  function renderWheelPickerHTML(pickerId, minutes) {
    const norm = ((minutes % 1440) + 1440) % 1440;
    const h = Math.floor(norm / 60);
    const m = norm % 60;
    const hoursHtml = Array.from({ length: 24 }, (_, i) =>
      `<div class="wheel-item ${i === h ? 'selected' : ''}" data-val="${i}">${String(i).padStart(2, "0")}</div>`
    ).join("");
    const minsHtml = Array.from({ length: 60 }, (_, i) =>
      `<div class="wheel-item ${i === m ? 'selected' : ''}" data-val="${i}">${String(i).padStart(2, "0")}</div>`
    ).join("");
    return `<div class="wheel-picker large" id="${pickerId}">
      <div class="wheel-col" data-unit="h"><div class="wheel-pad"></div>${hoursHtml}<div class="wheel-pad"></div></div>
      <span class="wheel-sep">:</span>
      <div class="wheel-col" data-unit="m"><div class="wheel-pad"></div>${minsHtml}<div class="wheel-pad"></div></div>
    </div>`;
  }

  function renderValueWheelHTML(pickerId, value, config) {
    const count = Math.round((config.max - config.min) / config.step);
    const selectedIndex = Math.max(0, Math.min(count, Math.round((value - config.min) / config.step)));
    const itemsHtml = Array.from({ length: count + 1 }, (_, index) => {
      const itemValue = Number((config.min + index * config.step).toFixed(4));
      return `<div class="wheel-item ${index === selectedIndex ? "selected" : ""}" data-val="${itemValue}">${itemValue.toFixed(1)}</div>`;
    }).join("");
    return `<div class="wheel-picker large value-wheel-picker" id="${pickerId}">
      <div class="wheel-col" data-unit="value"><div class="wheel-pad"></div>${itemsHtml}<div class="wheel-pad"></div></div>
      <span class="wheel-suffix">${config.suffix}</span>
    </div>`;
  }

  function bindDrumPicker(pickerId, minutes, onChangeMinutes) {
    const trigger = document.getElementById(pickerId);
    if (!trigger) return;
    trigger.addEventListener("click", () => {
      if (document.querySelector(".time-picker-overlay")) return;
      let currentMinutes = minutes;
      const overlay = document.createElement("div");
      overlay.className = "time-picker-overlay";
      overlay.innerHTML = `<section class="time-picker-dialog" role="dialog" aria-modal="true" aria-label="時間を選択">
        <div class="time-picker-heading"><span>時間を選択</span><button type="button" class="time-picker-close" aria-label="閉じる">✕</button></div>
        <div class="time-picker-value">${formatMinutes(currentMinutes)}</div>
        ${renderWheelPickerHTML(`${pickerId}Wheel`, currentMinutes)}
        <button type="button" class="time-picker-done">完了</button>
      </section>`;
      document.body.appendChild(overlay);
      const close = () => {
        overlay.remove();
        document.removeEventListener("keydown", onKeyDown);
      };
      const onKeyDown = event => { if (event.key === "Escape") close(); };
      overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
      overlay.querySelector(".time-picker-close").addEventListener("click", close);
      overlay.querySelector(".time-picker-done").addEventListener("click", close);
      document.addEventListener("keydown", onKeyDown);
      bindWheelPicker(overlay.querySelector(`#${pickerId}Wheel`), currentMinutes, value => {
        currentMinutes = value;
        overlay.querySelector(".time-picker-value").textContent = formatMinutes(value);
        const button = document.getElementById(pickerId);
        if (button) button.textContent = formatMinutes(value);
        onChangeMinutes(value);
      });
    });
  }

  function bindValueDrumPicker(pickerId, config, onChangeValue) {
    const trigger = document.getElementById(pickerId);
    if (!trigger) return;
    trigger.addEventListener("click", () => {
      if (document.querySelector(".time-picker-overlay")) return;
      const value = Number(trigger.dataset.value);
      const count = Math.round((config.max - config.min) / config.step);
      let currentIndex = Math.max(0, Math.min(count, Math.round((value - config.min) / config.step)));
      const currentValue = Number((config.min + currentIndex * config.step).toFixed(4));
      const wheelId = `${pickerId}ValueWheel`;
      const overlay = document.createElement("div");
      overlay.className = "time-picker-overlay";
      overlay.innerHTML = `<section class="time-picker-dialog" role="dialog" aria-modal="true" aria-label="${config.label}を選択">
        <div class="time-picker-heading"><span>${config.label}</span><button type="button" class="time-picker-close" aria-label="閉じる">✕</button></div>
        <div class="time-picker-value">${currentValue.toFixed(1)} ${config.suffix}</div>
        ${renderValueWheelHTML(wheelId, currentValue, config)}
        <button type="button" class="time-picker-done">完了</button>
      </section>`;
      document.body.appendChild(overlay);
      const close = () => {
        overlay.remove();
        document.removeEventListener("keydown", onKeyDown);
      };
      const onKeyDown = event => { if (event.key === "Escape") close(); };
      overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
      overlay.querySelector(".time-picker-close").addEventListener("click", close);
      overlay.querySelector(".time-picker-done").addEventListener("click", close);
      document.addEventListener("keydown", onKeyDown);
      bindValueWheelPicker(overlay.querySelector(`#${wheelId} .wheel-col`), currentIndex, config, nextValue => {
        currentIndex = Math.round((nextValue - config.min) / config.step);
        const selectedValue = Number((config.min + currentIndex * config.step).toFixed(4));
        overlay.querySelector(".time-picker-value").textContent = `${selectedValue.toFixed(1)} ${config.suffix}`;
        trigger.dataset.value = String(selectedValue);
        trigger.textContent = `${selectedValue.toFixed(1)} ${config.suffix}`;
        onChangeValue(selectedValue);
      });
    });
  }

  function bindValueWheelPicker(col, selectedIndex, config, onChangeValue) {
    if (!col) return;
    const count = Math.round((config.max - config.min) / config.step);
    const itemHeight = parseFloat(getComputedStyle(col.querySelector(".wheel-item")).height) || 50;
    let currentIndex = selectedIndex;
    col.scrollTop = currentIndex * itemHeight;
    const updateSelection = index => {
      const nextIndex = Math.max(0, Math.min(count, index));
      if (nextIndex === currentIndex) return;
      currentIndex = nextIndex;
      col.querySelectorAll(".wheel-item").forEach((el, i) => el.classList.toggle("selected", i === currentIndex));
      onChangeValue(Number((config.min + currentIndex * config.step).toFixed(4)));
    };
    let scrollTimer = null;
    col.addEventListener("scroll", () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        if (col.isConnected) updateSelection(Math.round(col.scrollTop / itemHeight));
      }, 80);
    });
    col.querySelectorAll(".wheel-item").forEach((el, index) => el.addEventListener("click", () => {
      col.scrollTop = index * itemHeight;
      updateSelection(index);
    }));
  }

  function bindWheelPicker(root, minutes, onChangeMinutes) {
    if (!root) return;
    const norm = ((minutes % 1440) + 1440) % 1440;
    let curH = Math.floor(norm / 60);
    let curM = norm % 60;
    const hCol = root.querySelector('.wheel-col[data-unit="h"]');
    const mCol = root.querySelector('.wheel-col[data-unit="m"]');
    const itemH = parseFloat(getComputedStyle(root.querySelector(".wheel-item")).height) || 50;
    if (hCol) hCol.scrollTop = curH * itemH;
    if (mCol) mCol.scrollTop = curM * itemH;
    function syncSelection(col, isHour) {
      const idx = Math.max(0, Math.min(isHour ? 23 : 59, Math.round(col.scrollTop / itemH)));
      col.querySelectorAll(".wheel-item").forEach((el, i) => el.classList.toggle("selected", i === idx));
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
      hCol.querySelectorAll(".wheel-item").forEach((el, i) => el.addEventListener("click", () => {
        hCol.scrollTo({ top: i * itemH, behavior: "smooth" });
        curH = i;
        onChangeMinutes(curH * 60 + curM);
      }));
    }
    if (mCol) {
      mCol.addEventListener("scroll", () => {
        clearTimeout(mTimer);
        mTimer = setTimeout(() => syncSelection(mCol, false), 80);
      });
      mCol.querySelectorAll(".wheel-item").forEach((el, i) => el.addEventListener("click", () => {
        mCol.scrollTo({ top: i * itemH, behavior: "smooth" });
        curM = i;
        onChangeMinutes(curH * 60 + curM);
      }));
    }
  }

  const pickerStyle = document.createElement("style");
  pickerStyle.textContent = `
    .time-picker-overlay { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 18px; background: rgba(0,0,0,.78); }
    .time-picker-dialog { width: min(100%, 360px); padding: 20px 18px 18px; border: 1px solid var(--border); border-radius: 16px; background: var(--surface); box-shadow: 0 16px 50px rgba(0,0,0,.5); text-align: center; }
    .time-picker-heading { display: flex; align-items: center; justify-content: space-between; color: var(--text-muted); font-size: 14px; font-weight: 700; }
    .time-picker-close { width: 36px; height: 36px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); color: var(--text); font-size: 17px; }
    .time-picker-value { margin: 14px 0 10px; color: var(--accent); font-size: 38px; line-height: 1.2; font-weight: 800; font-variant-numeric: tabular-nums; }
    .wheel-picker.large { display: flex; width: 100%; justify-content: center; gap: 12px; padding: 12px; border-radius: 12px; position: relative; }
    .wheel-picker.large::after { content: ''; position: absolute; left: 12px; right: 12px; top: 50%; height: 50px; transform: translateY(-50%); border-top: 1px solid var(--accent); border-bottom: 1px solid var(--accent); background: var(--accent-dim); pointer-events: none; }
    .wheel-picker.large .wheel-col { width: 84px; height: 150px; z-index: 1; }
    .wheel-picker.large .wheel-pad { height: 50px; }
    .wheel-picker.large .wheel-item { height: 50px; line-height: 50px; font-size: 25px; }
    .wheel-picker.large .wheel-item.selected { font-size: 30px; }
    .wheel-picker.large .wheel-sep { z-index: 1; font-size: 26px; }
    .wheel-picker.large.value-wheel-picker { gap: 8px; }
    .wheel-picker.large.value-wheel-picker .wheel-col { width: 140px; }
    .wheel-picker.large.value-wheel-picker .wheel-suffix { z-index: 1; font-size: 20px; font-weight: 700; }
    .time-picker-done { width: 100%; margin-top: 14px; padding: 11px; border: 0; border-radius: 8px; background: var(--accent); color: #000; font-size: 14px; font-weight: 800; }
    .timer-finish-overlay { position: fixed; inset: 0; z-index: 1200; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(0,0,0,.88); }
    .timer-finish-card { width: min(100%, 440px); padding: 28px 22px 24px; border: 2px solid var(--red); border-radius: 18px; background: var(--surface); box-shadow: 0 0 40px rgba(248,113,113,.24); text-align: center; }
    .timer-finish-title { margin: 0 0 10px; color: var(--red); font-size: 22px; font-weight: 900; }
    .timer-finish-label { margin: 0 0 24px; color: var(--text); font-size: 17px; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-line; }
    .timer-finish-stop { width: 100%; min-height: 88px; border: 0; border-radius: 12px; background: var(--red); color: #160606; font-size: 28px; font-weight: 900; cursor: pointer; box-shadow: 0 5px 0 rgba(150,25,25,.75); white-space: pre-line; line-height: 1.25; }
    .timer-finish-stop:active { transform: translateY(3px); box-shadow: 0 2px 0 rgba(150,25,25,.75); }
    .push-status-btn { display: none !important; }
  `;
  document.head.appendChild(pickerStyle);

  let swRegistration = null;
  async function initServiceWorker() {
    if (!("serviceWorker" in navigator)) return null;
    try {
      swRegistration = await navigator.serviceWorker.register("./js/sw.js");
      return swRegistration;
    } catch (e) { return null; }
  }

  // Timer completion is handled in-page; do not request or show browser notifications.
  async function requestNotificationPermission() {
    return ("Notification" in window) ? Notification.permission : "unsupported";
  }

  function formatCompletionTime(timestamp) {
    const target = new Date(timestamp);
    const now = new Date();
    const time = `${String(target.getHours()).padStart(2, "0")}:${String(target.getMinutes()).padStart(2, "0")}`;
    const isToday = target.getFullYear() === now.getFullYear()
      && target.getMonth() === now.getMonth()
      && target.getDate() === now.getDate();
    return isToday ? time : `${target.getMonth() + 1}/${target.getDate()} ${time}`;
  }

  function fireLocalNotification(title, body, completionAtMs, actionLabel) {
    let overlay = document.querySelector(".timer-finish-overlay");
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "timer-finish-overlay";
    const card = document.createElement("section");
    card.className = "timer-finish-card";
    card.setAttribute("role", "alertdialog");
    card.setAttribute("aria-modal", "true");
    const heading = document.createElement("h2");
    heading.className = "timer-finish-title";
    heading.textContent = "⏰ タイマー終了";
    const label = document.createElement("p");
    label.className = "timer-finish-label";
    const completionText = Number.isFinite(completionAtMs)
      ? formatCompletionTime(completionAtMs)
      : "";
    label.textContent = `${body || title || "タイマーが終了しました"}${completionText ? `\n完了時刻 ${completionText}` : ""}`;
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "timer-finish-stop";
    stop.textContent = actionLabel || (completionText ? `解除\n完了 ${completionText}` : "解除");
    stop.addEventListener("click", () => {
      overlay.remove();
      if (typeof window.acknowledgeLiveStepTimer === "function") {
        window.acknowledgeLiveStepTimer();
      } else if (typeof window.stopLiveStepTimer === "function") {
        window.stopLiveStepTimer();
      }
    });
    card.append(heading, label, stop);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    stop.focus();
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
    formatScheduleTime,
    formatCompletionTime,
    parseTimeToMinutes,
    getStepOffset,
    getMaxOffset,
    getBaseStartMinutes,
    anchorScheduleAfterStep,
    clearScheduleAnchorsAfterStep,
    getEstimatedEndMinutes,
    getStepAbsTime,
    getGroupHeaderLabel,
    buildAndroidClockIntentUrl,
    parseIngLines,
    parseStepLines,
    fetchGitHubJson,
    copyPrompt,
    pushGitHubJson,
    renderDrumPickerHTML,
    bindDrumPicker,
    bindValueDrumPicker,
    initServiceWorker,
    requestNotificationPermission,
    fireLocalNotification,
    formatDurationSec,
    toggleWakeLock
  };
})();
