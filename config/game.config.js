// config/game.config.js — 全局配置（fear-response / Fear Echo 恐惧回响）
export const GAME = {
  id: "fear-response",
  name: "Fear Echo",
  slug: "fear-response",
  version: "1.0.0",

  // 画面固定配置：横屏全屏渲染，禁止 9:16 竖屏
  design: { width: 1280, height: 720, aspect: 16 / 9 },

  // UI 主题： horror 深青绿色调（对应 styles.css 的 :root 变量）
  theme: { hue: 160, accent: null },

  levelsFile: "levels.js",

  // 帧目录约定：assets/images/frames/<角色>_<动作>_<序号>.png
  frames: {
    dir: "assets/images/frames/",
    manifest: "assets/images/frame-manifest.json",
    canvas: 256,
    baseline: 16
  },

  // 音频全部由 src/core/audio.js 运行时 WebAudio 合成，不加载任何音频文件
  audio: { master: 0.8 },

  // 玩法数值基线（第一人称 3D，单位 = 米 / 秒）
  play: {
    eyeHeight: 1.55,        // 视线高度
    moveSpeed: 3.4,         // 步行速度 m/s
    sprintSpeed: 5.2,       // 惊吓时奔跑上限
    lookSens: 0.0026,       // 鼠标视角灵敏度
    touchLookSens: 0.0042,  // 触屏视角灵敏度
    interactRange: 2.6,     // 交互距离
    maxHp: 100,
    hitDamage: 34,          // stalker 单次命中伤害
    invulnAfterHit: 1.6,    // 受击无敌秒数
    monsterChaseSpeed: 2.9,
    monsterPatrolSpeed: 1.1,
    monsterSight: 9.5,      // 发现玩家距离（有视线时）
    heartbeartBelowHp: 40   // 低血量心跳音
  }
};
