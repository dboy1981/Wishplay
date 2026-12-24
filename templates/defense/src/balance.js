// 调难度改这里。改完运行 node tests/simulate.mjs，看几种打法各能守到第几波。
// 距离的单位是格，时间是秒，血和伤害是点数。

export const start = {
  fu: 10, // 一共几个福
  coins: 110,
  gifts: [{ pad: 2, kind: 'cracker' }, { pad: 3, kind: 'lantern' }], // 开局送一座爆竹、一座灯笼，看一眼就知道怎么打
  first: 1.5 // 第一波几秒以后来
};

export const bell = { stun: 2, wait: 25 }; // 敲一次钟，全场停多久；隔多久才能再敲
export const refund = 0.6; // 拆掉退回几成
export const early = 1.5; // 提前叫下一波，每早一秒多给几个铜钱
export const clearBonus = wave => 20 + wave * 5; // 清完一波给的铜钱

// 年兽。hp 血，speed 每秒走几格，armor 每次挨打都减掉的伤害，coins 打倒掉的铜钱，
// fu 走进村扣几个福，steady 被震住的时间打几折
export const beasts = {
  nian: { name: '年兽', hp: 40, speed: 1.55, armor: 0, coins: 8, fu: 1, steady: 1 },
  swift: { name: '飞毛腿', hp: 30, speed: 2.8, armor: 0, coins: 6, fu: 1, steady: 1 },
  shell: { name: '铁壳', hp: 110, speed: 1, armor: 8, coins: 18, fu: 1, steady: 1 },
  ball: { name: '雪团子', hp: 13, speed: 1.6, armor: 0, coins: 2, fu: 1, steady: 1 },
  boss: { name: '大年', hp: 5200, speed: 0.72, armor: 3, coins: 100, fu: 4, steady: 0.5 }
};
// 越往后越难：血每波多几成，铁壳的皮每波厚一点。首领不跟着涨
export const tougher = wave => 1 + (wave - 1) * 0.15 + (wave - 1) ** 2 * 0.018;
export const thicker = wave => (wave - 1) * 0.5;

// 塔。每种三级，cost 是升到这一级要花的钱
export const towers = {
  cracker: { // 爆竹：单打一个，打得快。碰上皮厚的不管用
    name: '爆竹', does: '打一个',
    levels: [
      { cost: 50, range: 2.6, damage: 9, wait: 0.55, targets: 1 },
      { cost: 70, range: 2.8, damage: 14, wait: 0.5, targets: 1 },
      { cost: 120, range: 3.1, damage: 18, wait: 0.45, targets: 2 }
    ]
  },
  lantern: { // 灯笼：照到的年兽变慢、慢慢掉血，挨爆竹和烟花也更疼
    name: '灯笼', does: '照一圈',
    levels: [
      { cost: 60, range: 2.4, slow: 0.3, burn: 3 },
      { cost: 70, range: 2.7, slow: 0.38, burn: 5 },
      { cost: 120, range: 3.1, slow: 0.45, burn: 8 }
    ]
  },
  gong: { // 铜锣：隔一会儿震一圈，圈里的都停一下。专治扎堆
    name: '铜锣', does: '震一圈',
    levels: [
      { cost: 70, range: 2.3, damage: 10, wait: 2.8, stun: 0.7 },
      { cost: 80, range: 2.6, damage: 20, wait: 2.5, stun: 0.9 },
      { cost: 130, range: 2.9, damage: 34, wait: 2.2, stun: 1.1 }
    ]
  },
  rocket: { // 烟花：打得远，炸一片。飞过去要一会儿，跑得快的炸不着
    name: '烟花', does: '炸一片',
    levels: [
      { cost: 110, range: 4.5, damage: 30, wait: 2.6, splash: 1.15 },
      { cost: 120, range: 5, damage: 52, wait: 2.4, splash: 1.3 },
      { cost: 180, range: 5.8, damage: 86, wait: 2.2, splash: 1.5 }
    ]
  }
};
export const flight = { cracker: 0.18, rocket: 0.7 }; // 打出去以后多久落地
export const litBonus = 1.25; // 灯笼照着的年兽，挨爆竹和烟花时伤害变成几倍
export const calm = 1.5; // 被铜锣震醒以后，这么久不会再被震住

// 每一波来什么：[哪种, 几只, 隔多久出来一只, 晚多久开始]。rest 是最后一只出来以后，隔多久来下一波
export const waves = [
  { rest: 13, groups: [['nian', 6, 1.3, 0]] },
  { rest: 13, groups: [['nian', 7, 1.1, 0], ['swift', 3, 1, 5]] },
  { rest: 13, groups: [['ball', 10, 0.4, 0], ['nian', 4, 1.2, 4]] },
  { rest: 13, groups: [['swift', 6, 0.9, 0], ['nian', 6, 1, 4]] },
  { rest: 14, groups: [['shell', 3, 2.4, 0], ['nian', 8, 0.9, 3]] },
  { rest: 13, groups: [['ball', 24, 0.28, 0], ['swift', 8, 0.6, 5]] },
  { rest: 14, groups: [['shell', 5, 1.8, 0], ['nian', 10, 0.8, 3]] },
  { rest: 13, groups: [['swift', 20, 0.4, 0], ['ball', 16, 0.28, 5]] },
  { rest: 14, groups: [['shell', 8, 1.3, 0], ['nian', 8, 0.8, 4]] },
  { rest: 14, groups: [['ball', 36, 0.22, 0], ['swift', 14, 0.4, 4], ['shell', 3, 1.6, 6]] },
  { rest: 15, groups: [['shell', 10, 1.1, 0], ['nian', 16, 0.6, 2], ['swift', 16, 0.35, 9]] },
  { rest: 0, groups: [['boss', 1, 0, 0], ['ball', 30, 0.3, 4], ['nian', 8, 0.9, 10], ['shell', 4, 1.6, 14]] }
];
export const crumbs = { at: 0.5, count: 8 }; // 大年掉到一半血，抖落几只雪团子
