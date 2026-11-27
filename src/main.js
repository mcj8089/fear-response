// src/main.js — 启动：域名锁 → 逐帧清单 → three.js 引擎初始化（响应式横屏铺满）
import { enforceDomainLock } from "core/domainlock.js";

enforceDomainLock();                                    // 非授权域名：3 秒后跳 pipygames.com

const { GAME } = await import("config/game.config.js");
const { UI } = await import("ui/ui.js");
const { Game } = await import("game/main.js");
const { ensureMeta } = await import("core/share.js");
const { whenReady } = await import("core/ads.js");
const { resumeContext } = await import("core/audio.js");

ensureMeta({
  title: "Fear Echo - Escape the Manor",
  description: document.querySelector('meta[name="description"]')?.content || "",
  image: "poster.jpg"
});

const game = new Game(document.getElementById("game-root"), { GAME });
window.__fearEcho = game;                               // 无头抽查入口（只读）

// 首次交互解锁 WebAudio（浏览器自动播放策略）+ 指针锁由引擎按需申请
const unlock = () => { resumeContext(); document.removeEventListener("pointerdown", unlock); };
document.addEventListener("pointerdown", unlock);

whenReady().then((ok) => { if (!ok) console.warn("[boot] pipysdk 未就绪，广告按钮自动隐藏"); });
