// src/game/input.js — 第一人称输入：键盘移动 + 鼠标视角（指针锁）+ 触屏（左摇杆/右滑视角/交互按钮）。
// 事件直接挂 window（帧被节流时仍即时响应），游戏 tick 只读状态。
export function createInput() {
  const keys = new Set();
  const deltas = { yaw: 0, pitch: 0 };
  const touch = { moveX: 0, moveY: 0, lookX: 0, lookY: 0, interactTap: false };
  const isTouch = matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
  document.body.classList.toggle("pg-touch", isTouch);
  let pointerLocked = false;
  let interactPressed = false;

  const norm = (e) => e.code;

  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
    keys.add(norm(e));
    if (e.code === "KeyE" && !e.repeat) interactPressed = true;
    if (e.code === "Escape") onEsc?.();
  });
  window.addEventListener("keyup", (e) => keys.delete(norm(e)));
  window.addEventListener("blur", () => keys.clear());

  // 鼠标视角（指针锁内）+ 左键交互
  document.addEventListener("pointerlockchange", () => { pointerLocked = document.pointerLockElement != null; });
  window.addEventListener("mousemove", (e) => {
    if (!pointerLocked) return;
    deltas.yaw -= e.movementX * 0.0026;
    deltas.pitch -= e.movementY * 0.0026;
  });
  window.addEventListener("mousedown", (e) => {
    if (pointerLocked && e.button === 0) interactPressed = true;
  });

  // 触屏：左半摇杆、右半视角；tap 右侧不拖动 = 交互
  let joyId = null, lookId = null, joyCX = 0, joyCY = 0, lastLX = 0, lastLY = 0, lookMoved = 0, lastT = 0;
  const JOY_R = 56;
  window.addEventListener("pointerdown", (e) => {
    if (!isTouch) return;
    if (e.target.closest("#ui-root")) return;                    // UI 控件优先
    if (e.clientX < innerWidth * 0.45 && joyId === null) {
      joyId = e.pointerId; joyCX = e.clientX; joyCY = e.clientY;
    } else if (lookId === null) {
      lookId = e.pointerId; lastLX = e.clientX; lastLY = e.clientY;
      lookMoved = 0; lastT = performance.now();
    }
  });
  window.addEventListener("pointermove", (e) => {
    if (e.pointerId === joyId) {
      let dx = e.clientX - joyCX, dy = e.clientY - joyCY;
      const l = Math.hypot(dx, dy);
      if (l > JOY_R) { dx = (dx / l) * JOY_R; dy = (dy / l) * JOY_R; }
      touch.moveX = dx / JOY_R; touch.moveY = dy / JOY_R;
    } else if (e.pointerId === lookId) {
      const dx = e.clientX - lastLX, dy = e.clientY - lastLY;
      lookMoved += Math.abs(dx) + Math.abs(dy);
      touch.lookX += dx * 0.0042; touch.lookY += dy * 0.0042;
      lastLX = e.clientX; lastLY = e.clientY;
    }
  });
  const endPointer = (e) => {
    if (e.pointerId === joyId) { joyId = null; touch.moveX = 0; touch.moveY = 0; }
    if (e.pointerId === lookId) {
      // 轻点（位移小、时长短）= 交互
      if (lookMoved < 14 && performance.now() - lastT < 260) interactPressed = true;
      lookId = null;
    }
  };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);

  let onEsc = null;

  return {
    isTouch: () => isTouch,
    onEscape: (fn) => { onEsc = fn; },    /** 每帧取移动向量（-1..1）与视角增量 */
    sample() {
      let mx = 0, mz = 0;
      if (keys.has("KeyW") || keys.has("ArrowUp")) mz -= 1;
      if (keys.has("KeyS") || keys.has("ArrowDown")) mz += 1;
      if (keys.has("KeyA") || keys.has("ArrowLeft")) mx -= 1;
      if (keys.has("KeyD") || keys.has("ArrowRight")) mx += 1;
      mx += touch.moveX; mz += touch.moveY;
      const l = Math.hypot(mx, mz);
      if (l > 1) { mx /= l; mz /= l; }
      const yaw = deltas.yaw + touch.lookX;
      const pitch = deltas.pitch + touch.lookY;
      deltas.yaw = 0; deltas.pitch = 0; touch.lookX = 0; touch.lookY = 0;
      const interact = interactPressed;
      interactPressed = false;
      return { mx, mz, yaw, pitch, interact };
    },
    consumeInteract() { const v = interactPressed; interactPressed = false; return v; },
    requestPointerLock(el) {
      if (!isTouch && !pointerLocked) el.requestPointerLock?.();
    },
    exitPointerLock() { if (pointerLocked) document.exitPointerLock?.(); },
    isPointerLocked: () => pointerLocked,
    /** 触屏交互按钮注入 */
    pressInteract: () => { interactPressed = true; },
    /** 摇杆视觉状态（UI 轮询） */
    joyVisual: () => ({ active: joyId !== null, kx: touch.moveX, ky: touch.moveY })
  };
}
