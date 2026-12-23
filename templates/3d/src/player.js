// 人物怎么走、怎么跳、怎么站到浮台上。只算数，不画画，也不依赖浏览器。

// 调手感改这里。单位是米和秒
export const rules = {
  speed: 4.4,
  gravity: 25,
  jump: 8, // 起跳的速度
  airJump: 7, // 空中再跳一次的速度
  late: 0.1, // 走出边缘以后，这么久之内还能起跳
  early: 0.12, // 落地以前，提前这么久按也算
  step: 0.25, // 差这么一点没跳上去，就抬上去
  radius: 0.25, // 身体多粗
  height: 0.8 // 身体多高
};

// 人在不在这块浮台的正上方或正下方
export function isOver(solid, { x, z }) {
  const [dx, dz] = [Math.abs(x - solid.x), Math.abs(z - solid.z)];
  if (solid.round) return Math.hypot(dx, dz) < solid.w / 2 + rules.radius;
  return dx < solid.w / 2 + rules.radius && dz < solid.d / 2 + rules.radius;
}

export class Player {
  constructor(at) {
    this.place(at);
  }

  // 放到一个地方。x、y、z 是脚底的位置
  place({ x, y, z }) {
    Object.assign(this, { x, y, z, vx: 0, vy: 0, vz: 0, ground: null, airJumps: 0, sinceGround: Infinity, sincePress: Infinity });
  }

  // 过一小段时间。want 是往哪边走（x、y）和有没有按跳（jump）。
  // 返回发生了什么：'jump'、'airJump'、'land'，或者空的
  step(seconds, want, solids) {
    let event = '';
    const wasOn = this.ground;
    if (wasOn) for (const axis of ['x', 'y', 'z']) this[axis] += wasOn.moved[axis]; // 会动的浮台带着人走

    const grip = 1 - Math.exp(-seconds * (wasOn ? 16 : 8)); // 在空中转向慢一点
    this.vx += (want.x * rules.speed - this.vx) * grip;
    this.vz += (want.y * rules.speed - this.vz) * grip;
    this.x += this.vx * seconds;
    this.z += this.vz * seconds;
    for (const solid of solids) this.keepOut(solid);

    this.sinceGround = wasOn ? 0 : this.sinceGround + seconds;
    this.sincePress = want.jump ? 0 : this.sincePress + seconds;
    if (this.sincePress < rules.early) event = this.tryJump();

    const from = this.y;
    this.y += (this.vy - rules.gravity * seconds / 2) * seconds;
    this.vy -= rules.gravity * seconds;
    this.ground = null;
    for (const solid of solids) {
      if (!isOver(solid, this)) continue;
      const under = solid.y - solid.h - rules.height;
      if (this.vy <= 0 && from >= solid.y - rules.step && this.y <= solid.y) {
        this.y = solid.y;
        this.ground = solid;
      } else if (this.vy > 0 && from <= under && this.y > under) { // 头顶到了
        this.y = under;
        this.vy = 0;
      }
    }
    if (this.ground) {
      if (!wasOn && this.vy < -3) event ||= 'land';
      this.vy = 0;
      this.airJumps = 1;
    }
    return event;
  }

  tryJump() {
    const fromGround = this.sinceGround < rules.late;
    if (!fromGround && !this.airJumps) return '';
    if (!fromGround) this.airJumps -= 1;
    this.vy = fromGround ? rules.jump : rules.airJump;
    this.sinceGround = this.sincePress = Infinity;
    return fromGround ? 'jump' : 'airJump';
  }

  // 撞上侧面就停在外面
  keepOut(solid) {
    if (this.y >= solid.y - rules.step || this.y + rules.height <= solid.y - solid.h || !isOver(solid, this)) return;
    const [dx, dz] = [this.x - solid.x, this.z - solid.z];
    if (solid.round) {
      const far = (solid.w / 2 + rules.radius) / (Math.hypot(dx, dz) || 1);
      this.x = solid.x + dx * far;
      this.z = solid.z + dz * far;
      return;
    }
    const [inX, inZ] = [solid.w / 2 + rules.radius - Math.abs(dx), solid.d / 2 + rules.radius - Math.abs(dz)];
    if (inX < inZ) this.x += Math.sign(dx) * inX;
    else this.z += Math.sign(dz) * inZ;
  }
}
