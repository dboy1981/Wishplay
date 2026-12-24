// 骰子。同一个 seed 每次都掷出同一串数（0 到 1），所以同一个音听起来总是一样的，同一片荷塘也不会每次打开都变样。
export function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
