// 一局里的规则：点得准不准、连击、成绩。只算数，不画画也不出声，不依赖浏览器。
// 时间都是曲子的时间，单位是秒。

export const rules = {
  perfect: 0.055, // 早晚不超过这么多秒，算正好
  good: 0.12, // 不超过这么多，算稍早或稍晚。再晚就是漏了
  wait: 0.03, // 判漏之前再等一会儿，手指的消息可能晚到几毫秒
  kept: 0.15, // 长雨丝提前这么一点松手，也算按到底
  worth: { perfect: 1, good: 0.6, missed: 0 },
  flowers: [0.5, 0.7, 0.85, 0.95] // 准到多少，多开一朵。一朵都没够也开一朵
};

export const flowersFor = accuracy => 1 + rules.flowers.filter(need => accuracy >= need).length;

export class Round {
  constructor({ drops }) {
    this.drops = drops.map(drop => ({ ...drop, state: 'falling', grade: '', off: 0 })); // falling 还在落、holding 按着、done 结束
    this.next = 0; // 从这一滴往后还没结束
    this.combo = this.bestCombo = 0;
    this.counts = { perfect: 0, good: 0, missed: 0 };
    this.presses = 0; // 一共按下多少次，点空的也算
    this.offs = []; // 每次按下，离同一片荷叶上前后那几滴各差多少秒，用来看声音有没有对齐
  }

  // 点了一片荷叶。返回点中的那一滴和点得怎样，没点中返回 null
  press(lane, time) {
    this.presses += 1;
    for (const drop of this.drops) if (drop.lane === lane && Math.abs(time - drop.time) < 0.4) this.offs.push(time - drop.time);
    const drop = this.drops.find((drop, i) => i >= this.next && drop.state === 'falling' && drop.lane === lane && drop.time >= time - rules.good);
    if (!drop || drop.time > time + rules.good) return null;
    drop.off = time - drop.time;
    drop.grade = Math.abs(drop.off) <= rules.perfect ? 'perfect' : 'good';
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    if (drop.until) drop.state = 'holding';
    else this.finish(drop, drop.grade);
    return { kind: drop.grade, drop };
  }

  // 松开一片荷叶。长雨丝没按到底，断在一半以前算漏了，过了一半算稍早
  release(lane, time) {
    const drop = this.drops.find(drop => drop.state === 'holding' && drop.lane === lane);
    if (!drop) return null;
    if (time >= drop.until - rules.kept) return this.finish(drop, drop.grade, 'kept');
    this.combo = 0;
    return this.finish(drop, time - drop.time < (drop.until - drop.time) / 2 ? 'missed' : 'good', 'broken');
  }

  // 时间走到 time。返回这一刻漏掉的和按到底的
  step(time) {
    const events = [];
    for (let i = this.next; i < this.drops.length && this.drops[i].time <= time; i += 1) {
      const drop = this.drops[i];
      if (drop.state === 'holding' && time >= drop.until) events.push(this.finish(drop, drop.grade, 'kept'));
      if (drop.state === 'falling' && time > drop.time + rules.good + rules.wait) {
        this.combo = 0;
        events.push(this.finish(drop, 'missed'));
      }
    }
    while (this.drops[this.next]?.state === 'done') this.next += 1;
    return events;
  }

  finish(drop, grade, kind = grade) {
    drop.state = 'done';
    drop.grade = grade;
    this.counts[grade] += 1;
    return { kind, drop };
  }

  // 停下来的时候，正按着的都算按到底
  letGo() {
    for (const drop of this.drops) if (drop.state === 'holding') this.finish(drop, drop.grade);
  }

  // 正好的算一分，早晚一点的算大半分
  get points() {
    return Object.entries(this.counts).reduce((sum, [grade, count]) => sum + count * rules.worth[grade], 0);
  }

  get judged() {
    return this.counts.perfect + this.counts.good + this.counts.missed;
  }

  // 到现在为止有多准，0 到 1
  get accuracy() {
    return this.judged ? this.points / this.judged : 1;
  }

  // 整体早了（负的）还是晚了多少秒。蓝牙耳机能晚到 0.2 秒以上，那时候几乎一滴也点不中，所以不能只看点中的：
  // 把所有按下的时刻一起往前往后挪，看挪多少的时候，和谱面对上的最多。对不上一半，就是乱点的，不算
  get drift() {
    if (this.presses < 12) return 0;
    const close = shift => this.offs.filter(off => Math.abs(off - shift) < 0.07);
    const match = shift => close(shift).reduce((sum, off) => sum + 1 - Math.abs(off - shift) / 0.07, 0) - Math.abs(shift);
    let best = 0;
    for (let shift = -0.3; shift <= 0.3; shift += 0.01) if (match(shift) > match(best)) best = shift;
    const around = close(best).sort((a, b) => a - b);
    return around.length < this.presses / 2 ? 0 : around[around.length >> 1]; // 取中间的，几次手滑不影响
  }
}
