// src/art/theme.js — 美术层：把美术基调落到 CSS 变量（UI 材质主题），不生成任何 UI 图片
import { GAME } from "config/game.config.js";

export function applyTheme({ hue = GAME.theme.hue } = {}) {
  document.documentElement.style.setProperty("--hue", String(hue));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", `hsl(${hue} 55% 16%)`);
}

