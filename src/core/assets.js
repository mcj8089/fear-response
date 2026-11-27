// src/core/assets.js — 运行时资源 URL 的唯一出口。
// 两条约束：
// ① 相对本模块自身解析，而不是相对文档：宿主把页面挂到 /games/<slug>（无尾斜杠）或改写 history 后，
//    document.baseURI 会指向上一级目录，按文档解析的相对路径会让每一张帧图都 404。
// ② 带游戏标识查询串：本地多款游戏共用 localhost:8000 时路径完全同名，
//    浏览器会按 URL 复用上一款的 manifest / 帧图缓存，导致整片图片 404。
import { GAME } from "config/game.config.js";

const ROOT = new URL("../../", import.meta.url);
const STAMP = `${GAME.slug}@${GAME.version}`;

export function assetURL(path) {
  const url = new URL(String(path).replace(/^\/+/, ""), ROOT);
  url.searchParams.set("g", STAMP);
  return url.href;
}

/** 清单必须每次取最新：它决定后面请求哪些帧，缓存一份旧清单＝整批帧名对不上 */
export async function loadJSON(path) {
  const res = await fetch(assetURL(path), { cache: "no-store" });
  if (!res.ok) throw new AssetError([path]);
  return res.json();
}

export class AssetError extends Error {
  constructor(missing) {
    super(`asset load failed: ${missing.length} file(s)`);
    this.name = "AssetError";
    this.missing = missing;
  }
}