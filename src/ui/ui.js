// src/ui/ui.js — DOM 覆盖层：菜单 / HUD / 目标 / 交互提示 / 笔记 / 惊吓 / 引导 / 结算 / 分享。
// 全部控件由 styles.css 的材质组件渲染（零 UI 生图），文案一律走 i18n 的 t()。
import { t } from "core/i18n.js";
import { open as shareOpen, PLATFORMS, inviteText } from "core/share.js";
import { rewarded, canShow, track } from "core/ads.js";
import { FramePlayer } from "core/animator.js";
import { sfx, isMuted, toggleMute } from "core/audio.js";

const root = () => document.getElementById("ui-root");
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };

/** 文字写入统一走 textContent，昵称等用户输入绝不拼进 innerHTML */
function button(labelKey, variant = "", onClick, iconSvg = "") {
  const b = el("button", `btn ${variant}`);
  if (iconSvg) { const i = el("span", "btn__icon"); i.innerHTML = iconSvg; b.appendChild(i); }   // 图标只允许内置常量 SVG
  const s = el("span", "btn__label", t(labelKey));
  b.appendChild(s);
  b.addEventListener("click", (e) => { sfx("sfx_click", { volume: 0.5 }); onClick(e); });
  return b;
}

const ICONS = {
  play: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  share: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M18 8a3 3 0 10-2.83-4H15a3 3 0 00.17 4L9.4 11.7A3 3 0 109 15.3l5.75 3.06A3 3 0 1016 16l-5.6-3 5.75-3.06z"/></svg>',
  home: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-5H9v5H5a1 1 0 01-1-1z"/></svg>',
  help: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M12 2a10 10 0 100 20 10 10 0 000-20zm1 15h-2v-2h2zm.4-4.2c-.5.4-.9.7-.9 1.4h-2c0-1.3.7-2 1.4-2.6.6-.5.6-.9.6-1.4a1.8 1.8 0 00-3.6.2H7.4A3.8 3.8 0 0111 6.8c2 0 3.6 1.2 3.6 3 0 1.4-.9 2.1-1.2 2.8z"/></svg>',
  pause: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
  hand: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M9 11V4.5a1.5 1.5 0 013 0V10m0-1.5a1.5 1.5 0 013 0V11m0-.5a1.5 1.5 0 013 0v4a6.5 6.5 0 01-6.5 6.5h-1A6.5 6.5 0 014 14.5v-2a1.5 1.5 0 013 0V14"/></svg>',
  extra: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M12 2l2.9 6.3 6.9.6-5.2 4.6 1.6 6.8L12 17.3 5.8 20.9l1.6-6.8L2.2 8.9l6.9-.6z"/></svg>',
  sound: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9zm12.5 3a4.5 4.5 0 00-2.5-4v8a4.5 4.5 0 002.5-4zM14 2.2v2.1a7.8 7.8 0 010 15.4v2.1a9.9 9.9 0 000-19.6z"/></svg>',
  muted: '<svg class="btn__icon" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9zm15.6 3l2.1-2.1-1.4-1.4-2.1 2.1-2.1-2.1-1.4 1.4 2.1 2.1-2.1 2.1 1.4 1.4 2.1-2.1 2.1 2.1 1.4-1.4z"/></svg>'
};

/** 角落图标按钮：只显示图标（aria-label 供读屏），用于可省略的次要动作 */
function iconBtn(labelKey, iconKey, onClick) {
  const b = el("button", "btn btn--ghost btn--bare");
  b.setAttribute("aria-label", t(labelKey));
  b.title = t(labelKey);
  const i = el("span", "btn__icon"); i.innerHTML = ICONS[iconKey] || ICONS.share;   // 图标只允许内置常量 SVG
  b.appendChild(i);
  b.addEventListener("click", (e) => { sfx("sfx_click", { volume: 0.5 }); onClick(e); });
  return b;
}

/** 声音开关：图标 + aria-pressed 直接反映当前状态，菜单/HUD/暂停面板共用一份状态 */
function paintSound(b) {
  const muted = isMuted();
  const label = `${t(muted ? "menu.soundOff" : "menu.soundOn")} (M)`;
  b.setAttribute("aria-label", label);
  b.setAttribute("aria-pressed", String(muted));
  b.title = label;
  b.classList.toggle("is-muted", muted);
  const i = el("span", "btn__icon"); i.innerHTML = muted ? ICONS.muted : ICONS.sound;
  b.replaceChildren(i);
}

function soundBtn() {
  const b = el("button", "btn btn--ghost btn--bare sound-btn");
  b.dataset.sound = "1";
  paintSound(b);
  b.addEventListener("click", () => UI.toggleSound());
  return b;
}

/** 右上角动作收纳区：把可省略的次要按钮（分享/帮助/主页）收成图标 */
function corner(actions) {
  const c = el("div", "corner-actions");
  actions.forEach((a) => c.appendChild(a));
  return c;
}

export const UI = {
  onAction: null,
  guideKey: null,
  _promptEl: null,
  _lastPrompt: "",
  _viewFrames: null,
  _viewPlayer: null,
  _viewCanvas: null,
  _viewRAF: 0,

  init(handlers) {
    this.handlers = handlers;
    this.onAction = (name, payload) => this.handlers?.[name]?.(payload);
  },

  /* ---------- 声音开关（一键静音全部：环境音 + 音效） ---------- */
  toggleSound() {
    const muted = toggleMute();
    this.syncSound();
    if (!muted) sfx("sfx_pickup", { volume: 0.5 });   // 解除静音给一声确认，否则玩家不知道有没有生效
    toast(t(muted ? "menu.soundOff" : "menu.soundOn"));
  },

  syncSound() { root().querySelectorAll("[data-sound]").forEach(paintSound); },

  /** 清掉游戏内覆盖层（HUD/菜单/弹窗/提示/触屏层） */
  reset() {
    root().querySelectorAll(".hud, .objective, .prompt, .touch-controls, .viewmodel, .hint-banner, .panel, .modal, .guide, .coach, .toast").forEach((n) => n.remove());
    this._promptEl = null; this._lastPrompt = "";
  },

  /* ---------- 主菜单 ---------- */
  menu({ best = 0, level = 1 } = {}) {
    this.reset();
    const panel = el("div", "panel menu");
    panel.style.margin = "auto";
    panel.appendChild(el("h1", "panel__title", t("game.title")));
    panel.appendChild(el("p", "panel__sub", t("game.tagline")));
    const stats = el("div", "hud__group");
    stats.append(el("span", "chip", `${t("hud.level")} ${level}`), el("span", "chip", `${t("overlay.bestLabel")} ${best}`));
    panel.appendChild(stats);
    const row = el("div", "btn-row");
    const hasProgress = level > 1;
    if (hasProgress) row.append(button("menu.continue", "btn--primary", () => this.onAction("start"), ICONS.play));
    row.append(button(hasProgress ? "menu.restart" : "menu.play", hasProgress ? "btn--warn" : "btn--primary", () => { localStorage.setItem("fe-progress", "1"); this.onAction("start"); }, hasProgress ? "" : ICONS.play));
    panel.appendChild(row);
    // 可省略的次要动作收进右上角图标：声音 / 帮助（非弹框引导）/ 分享
    panel.appendChild(corner([
      soundBtn(),
      iconBtn("menu.howTo", "help", () => this.coach(this.guideSteps(), { storeKey: "fe-coach-menu" })),
      iconBtn("menu.share", "share", () => this.share({}))
    ]));
    root().append(el("div"), panel, el("div"));
  },

  /* ---------- HUD ---------- */
  hud(snap) {
    const top = root().querySelector(".hud");
    const topEl = top || el("div", "hud");
    topEl.replaceChildren();
    const left = el("div", "hud__group");
    left.append(el("span", "chip", `${t("hud.level")} ${snap.level}`));
    const bar = el("div", `bar ${snap.hp < 40 ? "bar--low" : ""}`);
    const fill = el("i", "bar__fill"); fill.style.width = `${Math.max(0, snap.hp)}%`;
    bar.append(fill, el("span", "bar__label", `${t("hud.health")} ${snap.hp}`));
    left.append(bar);
    // 物品栏
    const slots = el("div", "hud__group inv");
    for (const kind of ["key", "torch", "valve", "skull"]) {
      const owned = snap.items.includes(kind);
      slots.append(el("span", `chip inv__slot ${owned ? "inv__slot--on" : ""}`, owned ? t(`item.${kind}`) : t("hud.emptySlot")));
    }
    const right = el("div", "hud__group");
    const timeChip = el("span", "chip hud__time", `${t("hud.time")} ${snap.time}`);
    right.append(slots, timeChip, soundBtn(), button("menu.pause", "btn--ghost btn--icon", () => this.onAction("pause")));
    topEl.append(left, right);
    if (!top) root().prepend(topEl);
    this._timeChip = timeChip;
  },

  hudTime(sec) {
    if (this._timeChip) this._timeChip.textContent = `${t("hud.time")} ${sec}`;
  },

  /** 顶部目标条（非弹框，常显） */
  objective(key) {
    root().querySelector(".objective")?.remove();
    const o = el("div", "objective", `${t("hud.objective")}: ${t(key)}`);
    root().appendChild(o);
  },

  /** 准星交互提示（中央下方，非弹框） */
  prompt(key, keyHint) {
    if (!key) {
      if (this._promptEl) { this._promptEl.remove(); this._promptEl = null; this._lastPrompt = ""; }
      return;
    }
    const text = `${keyHint} · ${t(key)}`;
    if (this._lastPrompt === text) return;
    this._lastPrompt = text;
    if (!this._promptEl) { this._promptEl = el("div", "prompt"); root().appendChild(this._promptEl); }
    this._promptEl.textContent = text;
  },

  /* ---------- 笔记弹窗 ---------- */
  note(text, onClose = null) {
    const m = el("div", "modal");
    const box = el("div", "panel modal__box note");
    box.appendChild(el("h2", "panel__title", t("note.title")));
    box.appendChild(el("p", "note__text", text));
    const row = el("div", "btn-row");
    row.append(button("note.close", "btn--primary", () => { m.remove(); onClose?.(); }));
    box.appendChild(row);
    m.appendChild(box);
    root().appendChild(m);
    return m;
  },

  /* ---------- 惊吓覆盖层：fx_jumpscare 逐帧全屏闪现 ---------- */
  jumpscare(frames) {
    root().querySelector(".jumpscare")?.remove();
    const wrap = el("div", "jumpscare");
    const canvas = el("canvas", "jumpscare__canvas");
    const banner = el("div", "jumpscare__banner", t("jumpscare.banner"));
    wrap.append(canvas, banner);
    root().appendChild(wrap);
    const ctx = canvas.getContext("2d");
    const fit = () => { canvas.width = innerWidth; canvas.height = innerHeight; };
    fit();
    const player = new FramePlayer(frames, { fps: 14, loop: false });
    let raf = 0;
    const draw = () => {
      player.advance(1 / 60);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const im = player.current();
      const scale = Math.max(canvas.width / im.width, canvas.height / im.height) * 0.82;
      const w = im.width * scale, h = im.height * scale;
      ctx.drawImage(im, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      if (!player.done) raf = requestAnimationFrame(draw);
      else setTimeout(() => wrap.remove(), 120);
    };
    draw();
  },

  /* ---------- 第一人称手持火炬 viewmodel（逐帧 PNG 序列） ---------- */
  viewmodelSet(frames) {
    this._viewFrames = frames;
    if (this._viewCanvas) return;
    this._viewCanvas = el("canvas", "viewmodel");
    this._viewCanvas.width = 256; this._viewCanvas.height = 256;
    root().appendChild(this._viewCanvas);
    const ctx = this._viewCanvas.getContext("2d");
    this._viewPlayer = new FramePlayer(frames, { fps: 10, loop: true });
    const draw = () => {
      if (!this._viewCanvas.isConnected) return;
      this._viewRAF = requestAnimationFrame(draw);
      if (this._viewCanvas.style.visibility !== "visible") return;
      this._viewPlayer.advance(1 / 60);
      ctx.clearRect(0, 0, 256, 256);
      ctx.drawImage(this._viewPlayer.current(), 0, 0, 256, 256);
    };
    draw();
  },
  viewmodelShow(show) {
    if (this._viewCanvas) this._viewCanvas.style.visibility = show ? "visible" : "hidden";
  },

  /* ---------- 触屏控制：左摇杆（视觉）+ 右交互按钮 ---------- */
  touchControls() {
    if (!document.body.classList.contains("pg-touch")) return;
    root().querySelectorAll(".touch-controls").forEach((n) => n.remove());
    const wrap = el("div", "touch-controls");
    // 左摇杆（视觉底座，指针事件由 input.js 全局处理）
    const joy = el("div", "joystick");
    const knob = el("div", "joystick__knob");
    joy.appendChild(knob);
    // 右下交互按钮（独立圆形触控件，不占用 .btn 尺寸体系）
    const act = el("button", "act-btn");
    act.setAttribute("aria-label", t("guide.tapAction"));
    const i = el("span", "btn__icon"); i.innerHTML = ICONS.hand;
    act.appendChild(i);
    act.addEventListener("pointerdown", (e) => { e.preventDefault(); window.__feInput?.pressInteract(); });
    wrap.append(joy, el("div"), act);
    root().appendChild(wrap);
    // 摇杆视觉跟随（轮询 input 的摇杆状态）
    const poll = () => {
      if (!joy.isConnected) return;
      requestAnimationFrame(poll);
      const s = window.__feInput?.joyVisual?.();
      if (!s) return;
      knob.style.transform = s.active ? `translate(${s.kx * 40}px, ${s.ky * 40}px)` : "translate(0,0)";
      joy.classList.toggle("joystick--active", s.active);
    };
    poll();
  },

  /* ---------- 新手引导：三种模式，不局限于弹框 ---------- */
  /** 开局引导：非模态底部提示条（红线：引导不弹框）。指针全透传，自动消失，绝不挡指针锁。 */
  guide(force = false, storeKey = "fe-guide-done") {
    if (!force && localStorage.getItem(storeKey)) return false;
    root().querySelectorAll(".guide--tips").forEach((n) => n.remove());
    const overlay = el("div", "guide guide--tips");
    const card = el("div", "guide__tips");
    card.appendChild(el("div", "guide__tips-title", t("guide.title")));
    const row = el("div", "guide__tips-row");
    this.guideSteps().forEach(([k, key]) => {
      const chip = el("div", "guide__chip");
      chip.append(el("kbd", `key ${key === "●" ? "key--tap" : ""}`, key), el("span", "guide__chip-text", t(k)));
      row.appendChild(chip);
    });
    card.appendChild(row);
    overlay.appendChild(card);
    root().appendChild(overlay);
    document.body.classList.add("guide-on");
    this.guideKey = "tips";
    const done = () => {
      overlay.remove();
      document.body.classList.remove("guide-on");
      this.guideKey = null;
      localStorage.setItem(storeKey, "1");
      this.onAction?.("guide-done");
    };
    this._guideTimer && clearTimeout(this._guideTimer);
    this._guideTimer = setTimeout(done, 7000);
    return true;
  },

  guideSteps() {
    return document.body.classList.contains("pg-touch")
      ? [["guide.tapMove", "↕"], ["guide.tapLook", "⇄"], ["guide.tapAction", "●"]]
      : [["guide.move", "WASD"], ["guide.look", "Mouse"], ["guide.interact", "E"], ["guide.pause", "Esc"], ["guide.mute", "M"]];
  },

  coach(steps = this.guideSteps(), { storeKey = "fe-coach-done" } = {}) {
    if (localStorage.getItem(storeKey)) return false;
    const overlay = el("div", "coach");
    const tip = el("div", "coach__tip");
    overlay.appendChild(tip);
    let idx = 0;
    const render = () => {
      const [textKey, key] = steps[idx];
      tip.replaceChildren();
      const line = el("div"); line.style.cssText = "display:flex;gap:.5em;align-items:center";
      line.append(el("kbd", "key pulse", key || ""), el("span", "coach__text", t(textKey)));
      tip.appendChild(line);
      const last = idx === steps.length - 1;
      tip.appendChild(button(last ? "guide.skip" : "guide.next", "btn--primary", () => {
        if (last) { overlay.remove(); this.guideKey = null; localStorage.setItem(storeKey, "1"); this.onAction("guide-done"); }
        else { idx++; render(); }
      }));
    };
    render();
    root().appendChild(overlay);
    this.guideKey = "active";
    return true;
  },

  banner(textKey, { duration = 4200 } = {}) {
    const b = el("div", "hint-banner");
    b.appendChild(el("span", "hint-banner__text", t(textKey)));
    root().appendChild(b);
    setTimeout(() => b.remove(), duration);
    return b;
  },

  closeGuide() {
    if (this._guideTimer) { clearTimeout(this._guideTimer); this._guideTimer = null; }
    root().querySelectorAll(".guide, .coach").forEach((n) => n.remove());
    document.body.classList.remove("guide-on");
    this.guideKey = null;
  },

  /* ---------- 暂停 / 过关 / 终局 / 失败 ---------- */
  pause() {
    const m = el("div", "modal");
    const box = el("div", "panel modal__box");
    box.appendChild(el("h2", "panel__title", t("overlay.paused")));
    const row = el("div", "btn-row");
    row.append(
      button("menu.resume", "btn--primary", () => { m.remove(); this.onAction("resume"); }),
      button("menu.restart", "btn--warn", () => { m.remove(); this.onAction("restartLevel"); })
    );
    box.appendChild(row);
    box.appendChild(corner([
      soundBtn(),
      iconBtn("menu.share", "share", () => this.share({})),
      iconBtn("menu.levels", "home", () => { m.remove(); this.onAction("home"); })
    ]));
    m.appendChild(box);
    root().appendChild(m);
    return m;
  },

  clear({ level, isMilestone = false } = {}) {
    const m = el("div", "modal");
    const box = el("div", "panel modal__box");
    box.append(el("h2", "panel__title", t("overlay.clearTitle")),
      el("p", "panel__sub", `${t("overlay.scoreLabel")} ${level}${isMilestone ? " ★" : ""}`));
    const row = el("div", "btn-row");
    if (canShow("doubleScore")) {
      row.append(button("ad.double", "btn--good", async (e) => {
        e.currentTarget.disabled = true;
        const ok = await rewarded("doubleScore", () => { /* 分数奖励：下一关起始神智回满 */ });
        if (!ok) { toast(t("ad.unavailable")); e.currentTarget.disabled = false; } else toast(t("ad.rewarded"));
      }));
    }
    row.append(button("overlay.next", "btn--primary", () => { m.remove(); this.onAction("next"); }));
    box.appendChild(row);
    box.appendChild(corner([
      iconBtn("menu.share", "share", () => this.share({ score: String(level) })),
      iconBtn("menu.levels", "home", () => { m.remove(); this.onAction("home"); })
    ]));
    m.appendChild(box);
    root().appendChild(m);
    return m;
  },

  winFinal({} = {}) {
    const m = el("div", "modal");
    const box = el("div", "panel modal__box");
    box.append(el("h2", "panel__title", t("overlay.finalWin")),
      el("p", "panel__sub", `${t("overlay.scoreLabel")} 20`));
    const row = el("div", "btn-row");
    row.append(button("menu.play", "btn--primary", () => { m.remove(); localStorage.setItem("fe-progress", "1"); this.onAction("start"); }));
    box.appendChild(row);
    box.appendChild(corner([iconBtn("menu.share", "share", () => this.share({ score: "20" }))]));
    m.appendChild(box);
    root().appendChild(m);
    return m;
  },

  fail({ level } = {}) {
    const m = el("div", "modal");
    const box = el("div", "panel modal__box");
    box.append(el("h2", "panel__title", t("overlay.failTitle")),
      el("p", "panel__sub", `${t("hud.level")} ${level}`));
    const row = el("div", "btn-row");
    if (canShow("revive")) {
      row.append(button("ad.revive", "btn--primary", async (e) => {
        const btn = e.currentTarget; btn.disabled = true;
        toast(t("ad.waiting"));
        const ok = await rewarded("revive", () => { m.remove(); this.onAction("revive"); });
        if (!ok) { toast(t("ad.unavailable")); btn.disabled = false; }
      }));
    }
    row.append(button("overlay.retry", "btn--warn", () => { m.remove(); this.onAction("restartLevel"); }));
    box.appendChild(row);
    const cornerActs = [iconBtn("ad.extraLife", "extra", async () => {
      const ok = await rewarded("revive", () => this.onAction("reward", { kind: "extraRetry" }));
      if (!ok) toast(t("ad.unavailable")); else toast(t("ad.rewarded"));
    })];
    if (canShow("revive")) cornerActs.push(iconBtn("menu.share", "share", () => this.share({})));
    cornerActs.push(iconBtn("overlay.home", "home", () => { m.remove(); this.onAction("home"); }));
    box.appendChild(corner(cornerActs));
    m.appendChild(box);
    root().appendChild(m);
    return m;
  },

  /* ---------- 分享面板：昵称 + 10 平台 + 卡片下载 ---------- */
  share({ score = "", canvas = null } = {}) {
    const m = el("div", "modal");
    const box = el("div", "panel modal__box share");
    box.appendChild(el("h2", "panel__title", t("share.title")));

    const field = el("div", "share__field");
    const input = el("input", "input");
    input.placeholder = t("share.namePlaceholder");
    input.maxLength = 24;
    const preview = el("span", "panel__sub", inviteText(""));
    input.addEventListener("input", () => { preview.textContent = inviteText(input.value.trim()); });
    field.append(input);
    box.append(field, preview);

    const grid = el("div", "share__grid");
    for (const p of PLATFORMS) {
      const b = el("button", "share__item");
      const svg = el("span");
      svg.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
      b.append(svg, el("span", null, t(p.labelKey)));
      b.addEventListener("click", async () => {
        track("share_platform", { platform: p.id });
        await shareOpen(p.id, { name: input.value.trim(), score, canvas });
        toast(p.cardOnly ? t("share.savedImage") : t("share.copied"));
      });
      grid.appendChild(b);
    }
    box.appendChild(grid);
    const row = el("div", "btn-row");
    const copy = el("button", "btn btn--ghost");
    copy.append(el("span", "btn__label", t("share.copy")));
    copy.addEventListener("click", async () => {
      await navigator.clipboard?.writeText?.(inviteText(input.value.trim()));
      track("share_copy"); toast(t("share.copied"));
    });
    row.append(copy, button("menu.play", "btn--primary", () => m.remove()));
    box.appendChild(row);
    m.appendChild(box);
    root().appendChild(m);
    m.addEventListener("click", (e) => { if (e.target === m) m.remove(); });
    return m;
  },

  /** 开屏加载：真实资源进度 + 动画元素，禁止静态进度条 */
  bootProgress(ratio, labelKey = "boot.loading") {
    const boot = document.getElementById("boot");
    if (boot?.classList.contains("has-error")) return;   // 音频进度回调可能晚于失败，别把错误提示刷回 Loading
    const fill = document.getElementById("boot-fill");
    const tip = document.getElementById("boot-tip");
    if (fill) fill.style.width = `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
    if (tip) tip.textContent = t(labelKey);
  },
  bootDone() {
    const boot = document.getElementById("boot");
    if (!boot) return;
    boot.classList.remove("has-error");
    boot.querySelector(".boot__error")?.remove();
    boot.classList.add("is-done");
  },

  /** 加载失败：说清缺哪些文件 + 给重试出口。开屏绝不停在「没有下一步」的状态。 */
  bootError(err, onRetry) {
    const boot = document.getElementById("boot");
    const inner = boot?.querySelector(".boot__inner");
    if (!inner) return;
    boot.classList.remove("is-done");
    boot.classList.add("has-error");
    inner.querySelector(".boot__error")?.remove();

    const tip = document.getElementById("boot-tip");
    if (tip) tip.textContent = t("err.loadFailed");

    const box = el("div", "boot__error");
    box.appendChild(el("p", "boot__error-title", t("boot.failedTitle")));
    const missing = Array.isArray(err?.missing) ? err.missing : [];
    if (missing.length) {
      box.appendChild(el("p", "boot__error-sub", t("boot.missingFiles", { n: missing.length })));
      const list = el("ul", "boot__files");
      missing.slice(0, 6).forEach((f) => list.appendChild(el("li", null, f)));
      if (missing.length > 6) list.appendChild(el("li", "boot__files-more", t("boot.moreFiles", { n: missing.length - 6 })));
      box.appendChild(list);
    } else {
      box.appendChild(el("p", "boot__error-sub", t("boot.failedHint")));
    }
    const retry = el("button", "btn btn--primary boot__retry");
    retry.appendChild(el("span", "btn__label", t("boot.retry")));
    retry.addEventListener("click", () => { boot.classList.remove("has-error"); box.remove(); onRetry(); });
    box.appendChild(retry);
    inner.appendChild(box);
    retry.focus();
  }
};

export function toast(text) {
  const tEl = el("div", "toast", text);
  root().appendChild(tEl);
  setTimeout(() => tEl.remove(), 1800);
}
