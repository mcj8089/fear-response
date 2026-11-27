// config/levels.js — 关卡表（20 关：房间/章节制，难度递进）。
// 谜题类型：key=找钥匙开锁 / note=读笔记揭示钥匙 / webs=火把烧蛛网 / valve=阀门机关 /
//           skull=骷髅祭坛 / candles=点燃全部烛台 / escape=逃回车上（终局）
// 难度曲线：前 3 关教学（无怪物）、L5 引入巡逻 stalker、L8+ 蜘蛛网、L11+ 机关组合、
//           每 5 关里程碑（更大房间+更快怪物）、结尾平台期不出现断崖。

function levelAt(i) {
  const t = i - 1;
  const themes = ["foyer", "wing", "basement", "attic"];
  const theme = i === 20 ? "yard" : themes[Math.min(3, Math.floor(t / 5))];
  const size = [10 + Math.min(6, Math.floor(t / 4) * 2), 10 + Math.min(6, Math.floor(t / 4) * 2)];
  const monster = t < 4 ? null : {
    patrolSpeed: +(1.0 + t * 0.05).toFixed(2),
    chaseSpeed: +(2.5 + t * 0.03).toFixed(2),
    sight: +(8 + Math.min(3, t * 0.15)).toFixed(1)
  };
  let puzzle = "key";
  if (i <= 2) puzzle = "key";
  else if (i <= 4) puzzle = "note";
  else if (i <= 7) puzzle = i % 2 ? "key" : "candles";
  else if (i <= 10) puzzle = i % 3 === 0 ? "webs" : "note";
  else if (i <= 13) puzzle = ["valve", "webs", "key"][t % 3];
  else if (i <= 16) puzzle = ["skull", "valve", "note"][t % 3];
  else if (i <= 19) puzzle = ["skull", "webs", "candles"][t % 3];
  else puzzle = "escape";
  return {
    id: i,
    name: { en: `Room ${i}`, zh: `第 ${i} 室` },
    theme,
    puzzle,
    size,
    darkness: Math.min(0.92, 0.55 + t * 0.015),
    props: 5 + Math.min(7, t),
    monster,
    timeLimit: Math.max(75, 130 - t * 2),
    milestone: i % 5 === 0
  };
}

export const LEVELS = Array.from({ length: 20 }, (_, k) => levelAt(k + 1));

export const LEVEL_COUNT = LEVELS.length;
