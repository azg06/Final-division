// 键盘 + 鼠标输入系统。支持沿（wasPressed）与持续（isDown）两种语义。
export class Input {
  constructor(target = document) {
    this.target = target;
    this.keys = new Set();
    this.pressed = new Set();
    this.mouseButtons = new Set();
    this.mousePressed = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.pointerLocked = false;
    this._onKeyDown = (e) => {
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onMouseDown = (e) => {
      if (!this.mouseButtons.has(e.button)) this.mousePressed.add(e.button);
      this.mouseButtons.add(e.button);
    };
    this._onMouseUp = (e) => this.mouseButtons.delete(e.button);
    this._onMouseMove = (e) => {
      if (!this.pointerLocked) return;
      this.mouseDX += e.movementX || 0;
      this.mouseDY += e.movementY || 0;
    };
    this._onLockChange = () => {
      this.pointerLocked = this.target.pointerLockElement != null;
    };
    this._onBlur = () => { this.keys.clear(); this.mouseButtons.clear(); };

    target.addEventListener('keydown', this._onKeyDown);
    target.addEventListener('keyup', this._onKeyUp);
    target.addEventListener('mousedown', this._onMouseDown);
    target.addEventListener('mouseup', this._onMouseUp);
    target.addEventListener('mousemove', this._onMouseMove);
    document.addEventListener('pointerlockchange', this._onLockChange);
    window.addEventListener('blur', this._onBlur);
  }

  isDown(...codes) {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  wasPressed(...codes) {
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  isMouseDown(button = 0) { return this.mouseButtons.has(button); }
  wasMousePressed(button = 0) { return this.mousePressed.has(button); }

  // 每帧结束时调用，清空“本帧按下”事件与鼠标增量。
  endFrame() {
    this.pressed.clear();
    this.mousePressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  requestPointerLock() {
    try {
      const el = this.target.body || this.target.documentElement;
      const p = el.requestPointerLock?.();
      if (p && p.catch) p.catch(() => {});
    } catch {
      // 某些环境（无用户手势/嵌入式 iframe）会同步抛错；游戏已降级为无锁定游玩模式
    }
  }

  dispose() {
    const t = this.target;
    t.removeEventListener('keydown', this._onKeyDown);
    t.removeEventListener('keyup', this._onKeyUp);
    t.removeEventListener('mousedown', this._onMouseDown);
    t.removeEventListener('mouseup', this._onMouseUp);
    t.removeEventListener('mousemove', this._onMouseMove);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    window.removeEventListener('blur', this._onBlur);
  }
}
