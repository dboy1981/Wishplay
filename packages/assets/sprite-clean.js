// 2D 精灵图离线清理与规范打包工具（纯 JS、零外部依赖）：
// - 纯色背景自动检测/指定色抠图、封闭孔洞清理与边缘去溢色（chroma key + despill）
// - 伪像素画 1× 真实像素网格自动寻周期与中位数重采样
// - 单图 / 粗切网格 / 连通域自动切帧，并按统一脚底或中心锚点规范打包为 RGBA PNG 精灵表
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser } from '../checks/play.js';
import { assetAuthor, resolveInside, upsertCredit } from './path.js';

const NAMED_KEYS = {
  magenta: [255, 0, 255],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  white: [255, 255, 255],
  black: [0, 0, 0]
};

function parseKeyColor(value) {
  if (value === undefined || value === null || value === '' || value === 'auto') return { mode: 'auto' };
  if (value === 'none' || value === false) return { mode: 'none' };
  if (typeof value !== 'string') throw Error(`keyColor 格式不对：${value}`);
  const lower = value.trim().toLowerCase();
  if (lower === 'auto' || lower === 'none') return { mode: lower };
  if (Object.hasOwn(NAMED_KEYS, lower)) return { mode: 'fixed', name: lower, rgb: NAMED_KEYS[lower] };
  const hex = lower.replace(/^#/, '');
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return { mode: 'fixed', name: `#${hex}`, rgb: hex.split('').map(c => parseInt(c + c, 16)) };
  }
  if (/^[0-9a-f]{6}$/.test(hex)) {
    return { mode: 'fixed', name: `#${hex}`, rgb: [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)] };
  }
  throw Error(`不支持的 keyColor：${value}（可用 auto、none、green、magenta、blue、white、black 或 #RRGGBB）`);
}

function rgbHex([r, g, b]) {
  return `#${[r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function medianInt(arr) {
  if (!arr.length) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function colorSaturation([r, g, b]) {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

// 高饱和幕布用色度加权 YCbCr 距离，中性底（白/灰/黑）用归一化 RGB 欧氏距离
function keyDistance(r, g, b, [kr, kg, kb], sat) {
  const dr = r - kr;
  const dg = g - kg;
  const db = b - kb;
  if (sat >= 60) {
    const dY = 0.299 * dr + 0.587 * dg + 0.114 * db;
    const dCb = -0.169 * dr - 0.331 * dg + 0.5 * db;
    const dCr = 0.5 * dr - 0.419 * dg - 0.081 * db;
    return Math.hypot(dY * 0.55, dCb * 1.5, dCr * 1.5);
  }
  return Math.hypot(dr, dg, db) / Math.sqrt(3);
}

// 自动检测四边是否为均匀纯色背景；若四周本来已透明则跳过抠图
function detectAutoKey(rgba, w, h) {
  const rs = [];
  const gs = [];
  const bs = [];
  let total = 0;
  let transparent = 0;
  const sample = (x, y) => {
    const i = (y * w + x) * 4;
    total += 1;
    if (rgba[i + 3] < 16) {
      transparent += 1;
    } else {
      rs.push(rgba[i]);
      gs.push(rgba[i + 1]);
      bs.push(rgba[i + 2]);
    }
  };
  for (let x = 0; x < w; x++) {
    sample(x, 0);
    if (h > 1) sample(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    sample(0, y);
    if (w > 1) sample(w - 1, y);
  }
  if (total === 0 || transparent / total >= 0.15) return { applied: false, reason: 'already-transparent' };
  const rgb = [medianInt(rs), medianInt(gs), medianInt(bs)];
  const sat = colorSaturation(rgb);
  let close = 0;
  for (let i = 0; i < rs.length; i++) {
    if (keyDistance(rs[i], gs[i], bs[i], rgb, sat) <= 32) close += 1;
  }
  if (close / rs.length < 0.72) return { applied: false, reason: 'no-uniform-background' };
  return { applied: true, rgb };
}

function classifyScreen([kr, kg, kb]) {
  if (kg - Math.max(kr, kb) >= 40) return 'green';
  if (Math.min(kr, kb) - kg >= 40) return 'magenta';
  if (kb - Math.max(kr, kg) >= 40) return 'blue';
  return 'other';
}

function clearRgbWhereTransparent(rgba) {
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) {
      rgba[i] = 0;
      rgba[i + 1] = 0;
      rgba[i + 2] = 0;
    }
  }
}

// 抠除纯色背景、清理封闭镂空并做边缘去溢色与噪点清理（原地修改 rgba）
function keyAndDespill(rgba, w, h, { keySpec, tolerance, clearHoles, despill, hardAlpha, removeSpecks }) {
  clearRgbWhereTransparent(rgba);
  if (keySpec.mode === 'none') {
    return { applied: false, reason: 'disabled', keyColor: null, removedPixels: 0, holePixels: 0, despilledPixels: 0, speckPixels: 0 };
  }
  let keyRgb;
  let explicit = false;
  if (keySpec.mode === 'auto') {
    const detected = detectAutoKey(rgba, w, h);
    if (!detected.applied) {
      return { applied: false, reason: detected.reason, keyColor: null, removedPixels: 0, holePixels: 0, despilledPixels: 0, speckPixels: 0 };
    }
    keyRgb = detected.rgb;
  } else {
    keyRgb = keySpec.rgb;
    explicit = true;
  }

  const sat = colorSaturation(keyRgb);
  const screenType = classifyScreen(keyRgb);
  const totalPx = w * h;
  const dists = new Float32Array(totalPx);
  for (let p = 0; p < totalPx; p++) {
    const i = p * 4;
    dists[p] = rgba[i + 3] === 0 ? 0 : keyDistance(rgba[i], rgba[i + 1], rgba[i + 2], keyRgb, sat);
  }

  // 阶段 A：四边 4-邻域漫水清理外部背景
  const visited = new Uint8Array(totalPx);
  const queue = new Int32Array(totalPx);
  let head = 0;
  let tail = 0;
  let removedPixels = 0;
  const trySeed = (x, y) => {
    const p = y * w + x;
    if (visited[p]) return;
    if (rgba[p * 4 + 3] === 0 || dists[p] <= tolerance) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };
  for (let x = 0; x < w; x++) {
    trySeed(x, 0);
    if (h > 1) trySeed(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    trySeed(0, y);
    if (w > 1) trySeed(w - 1, y);
  }
  while (head < tail) {
    const p = queue[head++];
    const i = p * 4;
    if (rgba[i + 3] > 0) {
      rgba[i] = 0;
      rgba[i + 1] = 0;
      rgba[i + 2] = 0;
      rgba[i + 3] = 0;
      removedPixels += 1;
    }
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) trySeed(x - 1, y);
    if (x + 1 < w) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y + 1 < h) trySeed(x, y + 1);
  }

  // 阶段 B：清理内部封闭背景孔洞（如腿间、臂间镂空）。自动模式下仅对高饱和幕布启用，避免误抠白底人物的白眼或衣服
  let holePixels = 0;
  if (clearHoles && (explicit || sat >= 60)) {
    const holeTol = Math.min(tolerance * 0.72, 32);
    const meanTol = Math.min(tolerance * 0.6, 26);
    const seen = new Uint8Array(totalPx);
    for (let start = 0; start < totalPx; start++) {
      if (seen[start] || rgba[start * 4 + 3] === 0 || dists[start] > holeTol) continue;
      const comp = [];
      let qh = 0;
      let qt = 0;
      seen[start] = 1;
      queue[qt++] = start;
      let sumDist = 0;
      while (qh < qt) {
        const p = queue[qh++];
        comp.push(p);
        sumDist += dists[p];
        const x = p % w;
        const y = (p - x) / w;
        const neighbors = [];
        if (x > 0) neighbors.push(p - 1);
        if (x + 1 < w) neighbors.push(p + 1);
        if (y > 0) neighbors.push(p - w);
        if (y + 1 < h) neighbors.push(p + w);
        for (const np of neighbors) {
          if (!seen[np] && rgba[np * 4 + 3] > 0 && dists[np] <= holeTol) {
            seen[np] = 1;
            queue[qt++] = np;
          }
        }
      }
      if (sumDist / comp.length <= meanTol) {
        for (const p of comp) {
          const i = p * 4;
          rgba[i] = 0;
          rgba[i + 1] = 0;
          rgba[i + 2] = 0;
          rgba[i + 3] = 0;
          holePixels += 1;
        }
      }
    }
  }

  // 阶段 C：边缘 2px 带净化与去溢色（despill + 硬/软边处理）
  let despilledPixels = 0;
  if (despill || hardAlpha) {
    const edgeRing = new Uint8Array(totalPx); // 1 = 紧邻透明，2 = 次外层
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (rgba[p * 4 + 3] === 0) continue;
        let touchesTransparent = false;
        for (let dy = -1; dy <= 1 && !touchesTransparent; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            if (rgba[(ny * w + nx) * 4 + 3] === 0) {
              touchesTransparent = true;
              break;
            }
          }
        }
        if (touchesTransparent) edgeRing[p] = 1;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (rgba[p * 4 + 3] === 0 || edgeRing[p] === 1) continue;
        let touchesRing1 = false;
        for (let dy = -1; dy <= 1 && !touchesRing1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            if (edgeRing[ny * w + nx] === 1) {
              touchesRing1 = true;
              break;
            }
          }
        }
        if (touchesRing1) edgeRing[p] = 2;
      }
    }

    const softOuter = Math.max(tolerance + 10, tolerance * 1.65);
    const hardCut = Math.max(tolerance + 4, tolerance * 1.25);
    const [kr, kg, kb] = keyRgb;

    for (let p = 0; p < totalPx; p++) {
      const ring = edgeRing[p];
      if (!ring) continue;
      const i = p * 4;
      let r = rgba[i];
      let g = rgba[i + 1];
      let b = rgba[i + 2];
      let a = rgba[i + 3];
      const d = dists[p];
      let changed = false;

      if (ring === 1 && (d <= softOuter || a < 255)) {
        if (hardAlpha) {
          if (d <= hardCut || a < 128) {
            rgba[i] = 0;
            rgba[i + 1] = 0;
            rgba[i + 2] = 0;
            rgba[i + 3] = 0;
            removedPixels += 1;
            continue;
          }
          if (a < 255) {
            a = 255;
            changed = true;
          }
        } else if (d <= softOuter) {
          const frac = Math.max(0.05, Math.min(1, (d - tolerance) / Math.max(1, softOuter - tolerance)));
          const newA = Math.round(Math.min(a, frac * 255));
          if (newA < 12) {
            rgba[i] = 0;
            rgba[i + 1] = 0;
            rgba[i + 2] = 0;
            rgba[i + 3] = 0;
            removedPixels += 1;
            continue;
          }
          // 逆混合去除边缘背景渗透
          const alphaF = newA / 255;
          r = Math.max(0, Math.min(255, Math.round((r - (1 - alphaF) * kr) / alphaF)));
          g = Math.max(0, Math.min(255, Math.round((g - (1 - alphaF) * kg) / alphaF)));
          b = Math.max(0, Math.min(255, Math.round((b - (1 - alphaF) * kb) / alphaF)));
          a = newA;
          changed = true;
        }
      }

      if (despill) {
        if (screenType === 'green' && g > Math.max(r, b) + 6) {
          g = Math.max(r, b);
          changed = true;
        } else if (screenType === 'magenta' && Math.min(r, b) > g + 10) {
          const excess = Math.min(r, b) - g;
          const factor = ring === 1 ? 0.85 : 0.55;
          r = Math.max(g, Math.round(r - excess * factor));
          b = Math.max(g, Math.round(b - excess * factor));
          changed = true;
        } else if (screenType === 'blue' && b > Math.max(r, g) + 6) {
          b = Math.max(r, g);
          changed = true;
        }
      }

      if (changed) {
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = a;
        despilledPixels += 1;
      }
    }
  }

  // 阶段 D：清理抠图后留在空白处的孤立 1-2px 残渣噪点
  let speckPixels = 0;
  if (removeSpecks && (removedPixels > 0 || holePixels > 0)) {
    const labels = new Int32Array(totalPx);
    const sizes = [0];
    let nextLabel = 0;
    for (let start = 0; start < totalPx; start++) {
      if (labels[start] || rgba[start * 4 + 3] === 0) continue;
      nextLabel += 1;
      let qh = 0;
      let qt = 0;
      labels[start] = nextLabel;
      queue[qt++] = start;
      while (qh < qt) {
        const p = queue[qh++];
        const x = p % w;
        const y = (p - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
            const np = ny * w + nx;
            if (!labels[np] && rgba[np * 4 + 3] > 0) {
              labels[np] = nextLabel;
              queue[qt++] = np;
            }
          }
        }
      }
      sizes.push(qt);
    }

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const lab = labels[p];
        if (!lab || sizes[lab] > 2) continue;
        // 周围 3px 内如果紧贴大主体（例如角色的眼睛反光/断开的 1px 细节），则保留
        let nearBody = false;
        for (let dy = -3; dy <= 3 && !nearBody; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -3; dx <= 3; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const nl = labels[ny * w + nx];
            if (nl && sizes[nl] >= 8) {
              nearBody = true;
              break;
            }
          }
        }
        if (!nearBody) {
          const i = p * 4;
          rgba[i] = 0;
          rgba[i + 1] = 0;
          rgba[i + 2] = 0;
          rgba[i + 3] = 0;
          speckPixels += 1;
        }
      }
    }
  }

  return {
    applied: true,
    keyColor: rgbHex(keyRgb),
    removedPixels,
    holePixels,
    despilledPixels,
    speckPixels
  };
}

// 在一维梯度剖面上寻找放大的像素块周期（2..maxP）与相位；优先返回满足阈值的最小基频避免倍频误判
function detectAxisPeriod(profile, activeMask) {
  const n = profile.length;
  const maxP = Math.min(32, Math.floor((n + 1) / 4));
  if (maxP < 2) return null;

  const candidates = [];
  for (let p = 2; p <= maxP; p++) {
    let bestRatio = 0;
    let bestPhase = 0;
    let bestOn = 0;
    for (let phase = 0; phase < p; phase++) {
      let onSum = 0;
      let onCount = 0;
      let offSum = 0;
      let offCount = 0;
      for (let i = 0; i < n; i++) {
        if (!activeMask[i]) continue;
        if (i % p === phase) {
          onSum += profile[i];
          onCount += 1;
        } else {
          offSum += profile[i];
          offCount += 1;
        }
      }
      if (onCount < 2 || offCount < 2) continue;
      const onMean = onSum / onCount;
      const offMean = offSum / offCount;
      const ratio = onMean / (offMean + 1);
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestPhase = phase;
        bestOn = onMean;
      }
    }
    if (bestOn >= 18 && bestRatio >= 2.2) {
      candidates.push({ period: p, phase: bestPhase, ratio: bestRatio, onMean: bestOn });
    }
  }
  if (!candidates.length) return null;

  candidates.sort((a, b) => b.ratio - a.ratio);
  let chosen = candidates[0];
  // 若存在更小基频因子且得分接近，优先选基频（避免把 4px 块误判成 8px）
  for (const c of candidates) {
    if (c.period < chosen.period && chosen.period % c.period === 0 && c.ratio >= chosen.ratio * 0.65) {
      chosen = c;
    }
  }
  return { period: chosen.period, offset: (chosen.phase + 1) % chosen.period, ratio: Number(chosen.ratio.toFixed(2)) };
}

function detectPixelGrid(rgba, w, h) {
  const gx = new Float64Array(Math.max(0, w - 1));
  const gxActive = new Uint8Array(Math.max(0, w - 1));
  const gy = new Float64Array(Math.max(0, h - 1));
  const gyActive = new Uint8Array(Math.max(0, h - 1));

  for (let x = 0; x < w - 1; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y < h; y++) {
      const a = (y * w + x) * 4;
      const b = a + 4;
      if (rgba[a + 3] === 0 && rgba[b + 3] === 0) continue;
      sum += Math.abs(rgba[a] - rgba[b]) + Math.abs(rgba[a + 1] - rgba[b + 1]) + Math.abs(rgba[a + 2] - rgba[b + 2]) + Math.abs(rgba[a + 3] - rgba[b + 3]);
      count += 1;
    }
    if (count > 0) {
      gx[x] = sum / count;
      gxActive[x] = 1;
    }
  }
  for (let y = 0; y < h - 1; y++) {
    let sum = 0;
    let count = 0;
    for (let x = 0; x < w; x++) {
      const a = (y * w + x) * 4;
      const b = a + w * 4;
      if (rgba[a + 3] === 0 && rgba[b + 3] === 0) continue;
      sum += Math.abs(rgba[a] - rgba[b]) + Math.abs(rgba[a + 1] - rgba[b + 1]) + Math.abs(rgba[a + 2] - rgba[b + 2]) + Math.abs(rgba[a + 3] - rgba[b + 3]);
      count += 1;
    }
    if (count > 0) {
      gy[y] = sum / count;
      gyActive[y] = 1;
    }
  }

  const rx = detectAxisPeriod(gx, gxActive);
  const ry = detectAxisPeriod(gy, gyActive);
  if (!rx && !ry) return null;
  if (rx && ry) {
    // 若两轴周期接近或相同，取统一周期保证正方形逻辑像素
    if (Math.abs(rx.period - ry.period) <= 1) {
      const p = rx.ratio >= ry.ratio ? rx.period : ry.period;
      return { periodX: p, periodY: p, offsetX: rx.offset % p, offsetY: ry.offset % p };
    }
    return { periodX: rx.period, periodY: ry.period, offsetX: rx.offset, offsetY: ry.offset };
  }
  const single = rx || ry;
  return { periodX: single.period, periodY: single.period, offsetX: rx ? rx.offset : 0, offsetY: ry ? ry.offset : 0 };
}

// 按逻辑像素格内部核心区域的中位数重采样到真实 1× 整数像素画
function resamplePixelGrid(rgba, w, h, { periodX, periodY, offsetX = 0, offsetY = 0 }) {
  const outW = Math.max(1, Math.floor((w - offsetX) / periodX));
  const outH = Math.max(1, Math.floor((h - offsetY) / periodY));
  const out = new Uint8Array(outW * outH * 4);
  const xMargin = periodX >= 3 ? Math.floor(periodX * 0.2) : 0;
  const yMargin = periodY >= 3 ? Math.floor(periodY * 0.2) : 0;

  for (let cy = 0; cy < outH; cy++) {
    const y0 = offsetY + cy * periodY + yMargin;
    const y1 = Math.max(y0 + 1, offsetY + (cy + 1) * periodY - yMargin);
    for (let cx = 0; cx < outW; cx++) {
      const x0 = offsetX + cx * periodX + xMargin;
      const x1 = Math.max(x0 + 1, offsetX + (cx + 1) * periodX - xMargin);
      const rs = [];
      const gs = [];
      const bs = [];
      let total = 0;
      let transparent = 0;
      for (let y = y0; y < y1 && y < h; y++) {
        for (let x = x0; x < x1 && x < w; x++) {
          const i = (y * w + x) * 4;
          total += 1;
          if (rgba[i + 3] < 128) {
            transparent += 1;
          } else {
            rs.push(rgba[i]);
            gs.push(rgba[i + 1]);
            bs.push(rgba[i + 2]);
          }
        }
      }
      if (!total || transparent > total / 2 || !rs.length) continue;
      const oi = (cy * outW + cx) * 4;
      out[oi] = medianInt(rs);
      out[oi + 1] = medianInt(gs);
      out[oi + 2] = medianInt(bs);
      out[oi + 3] = 255;
    }
  }
  return { rgba: out, width: outW, height: outH };
}

function findBounds(rgba, w, sx, sy, sw, sh) {
  let minX = sw;
  let maxX = -1;
  let minY = sh;
  let maxY = -1;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (rgba[((sy + y) * w + (sx + x)) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: sx + minX, y: sy + minY, w: maxX - minX + 1, h: maxY - minY + 1, localX: minX, localY: minY };
}

function extractComponents(rgba, w, h, mergeGap = 2) {
  const totalPx = w * h;
  const visited = new Uint8Array(totalPx);
  const queue = new Int32Array(totalPx);
  const boxes = [];

  for (let start = 0; start < totalPx; start++) {
    if (visited[start] || rgba[start * 4 + 3] === 0) continue;
    let qh = 0;
    let qt = 0;
    visited[start] = 1;
    queue[qt++] = start;
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    while (qh < qt) {
      const p = queue[qh++];
      const x = p % w;
      const y = (p - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
          const np = ny * w + nx;
          if (!visited[np] && rgba[np * 4 + 3] > 0) {
            visited[np] = 1;
            queue[qt++] = np;
          }
        }
      }
    }
    boxes.push({ x: minX, y: minY, x2: maxX, y2: maxY, area: qt });
  }
  if (!boxes.length) return [];

  // 先按 Y 轴重叠聚类成行带，再在每行内按 X 轴重叠或贴近（<= mergeGap）合并属于同一角色的部件
  boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  const bands = [];
  for (const box of boxes) {
    const band = bands.find(b => box.y <= b.y2 + mergeGap && box.y2 >= b.y - mergeGap);
    if (band) {
      band.y = Math.min(band.y, box.y);
      band.y2 = Math.max(band.y2, box.y2);
      band.items.push(box);
    } else {
      bands.push({ y: box.y, y2: box.y2, items: [box] });
    }
  }

  const frames = [];
  for (const band of bands) {
    band.items.sort((a, b) => a.x - b.x);
    const merged = [];
    for (const item of band.items) {
      const prev = merged[merged.length - 1];
      if (prev && item.x <= prev.x2 + mergeGap) {
        prev.x = Math.min(prev.x, item.x);
        prev.y = Math.min(prev.y, item.y);
        prev.x2 = Math.max(prev.x2, item.x2);
        prev.y2 = Math.max(prev.y2, item.y2);
        prev.area += item.area;
      } else {
        merged.push({ ...item });
      }
    }
    for (const m of merged) {
      frames.push({
        empty: false,
        srcCellW: m.x2 - m.x + 1,
        srcCellH: m.y2 - m.y + 1,
        bounds: { x: m.x, y: m.y, w: m.x2 - m.x + 1, h: m.y2 - m.y + 1, localX: 0, localY: 0 }
      });
    }
  }
  return frames;
}

function sliceFrames(rgba, w, h, { slice, cols, rows, dropEmpty }) {
  const mode = slice ?? (cols || rows ? 'grid' : 'single');
  if (mode === 'single') {
    const bounds = findBounds(rgba, w, 0, 0, w, h);
    return {
      mode,
      frames: bounds
        ? [{ empty: false, srcCellW: w, srcCellH: h, bounds }]
        : []
    };
  }
  if (mode === 'grid') {
    const cCount = cols ?? 1;
    const rCount = rows ?? 1;
    const cellW = Math.floor(w / cCount);
    const cellH = Math.floor(h / rCount);
    if (cellW < 1 || cellH < 1) throw Error(`图片尺寸 ${w}×${h} 无法切成 ${cCount}×${rCount} 格`);
    const frames = [];
    for (let r = 0; r < rCount; r++) {
      for (let c = 0; c < cCount; c++) {
        const bounds = findBounds(rgba, w, c * cellW, r * cellH, cellW, cellH);
        if (!bounds && dropEmpty) continue;
        frames.push({ empty: !bounds, srcCellW: cellW, srcCellH: cellH, bounds });
      }
    }
    return { mode, cols: cCount, rows: rCount, frames };
  }
  if (mode === 'components') {
    return { mode, frames: extractComponents(rgba, w, h) };
  }
  throw Error(`不支持的 slice 模式：${mode}（可用 single、grid、components）`);
}

// 缩放单帧像素块：像素画或硬边用最近邻，软边 HD 用预乘面积平均下采样
function resizeBlock(srcRgba, srcW, bounds, dstW, dstH, nearest) {
  const out = new Uint8Array(dstW * dstH * 4);
  if (dstW === bounds.w && dstH === bounds.h) {
    for (let y = 0; y < dstH; y++) {
      const srcRow = ((bounds.y + y) * srcW + bounds.x) * 4;
      const dstRow = y * dstW * 4;
      out.set(srcRgba.subarray(srcRow, srcRow + dstW * 4), dstRow);
    }
    return out;
  }
  if (nearest) {
    for (let y = 0; y < dstH; y++) {
      const sy = bounds.y + Math.min(bounds.h - 1, Math.floor((y + 0.5) * bounds.h / dstH));
      for (let x = 0; x < dstW; x++) {
        const sx = bounds.x + Math.min(bounds.w - 1, Math.floor((x + 0.5) * bounds.w / dstW));
        const si = (sy * srcW + sx) * 4;
        const di = (y * dstW + x) * 4;
        out[di] = srcRgba[si];
        out[di + 1] = srcRgba[si + 1];
        out[di + 2] = srcRgba[si + 2];
        out[di + 3] = srcRgba[si + 3];
      }
    }
    return out;
  }
  const scaleX = bounds.w / dstW;
  const scaleY = bounds.h / dstH;
  for (let y = 0; y < dstH; y++) {
    const fy0 = y * scaleY;
    const fy1 = Math.min(bounds.h, (y + 1) * scaleY);
    const iy0 = Math.floor(fy0);
    const iy1 = Math.max(iy0 + 1, Math.ceil(fy1));
    for (let x = 0; x < dstW; x++) {
      const fx0 = x * scaleX;
      const fx1 = Math.min(bounds.w, (x + 1) * scaleX);
      const ix0 = Math.floor(fx0);
      const ix1 = Math.max(ix0 + 1, Math.ceil(fx1));
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let wSum = 0;
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, fy1) - Math.max(sy, fy0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, fx1) - Math.max(sx, fx0);
          if (wx <= 0) continue;
          const weight = wx * wy;
          const si = ((bounds.y + sy) * srcW + (bounds.x + sx)) * 4;
          const af = srcRgba[si + 3] / 255;
          rSum += srcRgba[si] * af * weight;
          gSum += srcRgba[si + 1] * af * weight;
          bSum += srcRgba[si + 2] * af * weight;
          aSum += af * weight;
          wSum += weight;
        }
      }
      if (wSum > 0 && aSum > 0) {
        const di = (y * dstW + x) * 4;
        const alpha = aSum / wSum;
        out[di] = Math.max(0, Math.min(255, Math.round(rSum / aSum)));
        out[di + 1] = Math.max(0, Math.min(255, Math.round(gSum / aSum)));
        out[di + 2] = Math.max(0, Math.min(255, Math.round(bSum / aSum)));
        out[di + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255)));
      }
    }
  }
  return out;
}

function packFrames(rgba, w, h, sliced, { frameWidth, frameHeight, align, padding, columns, nearestScale }) {
  const nonEmpty = sliced.frames.filter(f => !f.empty);
  if (!nonEmpty.length) throw Error('清理后没有剩下可见像素，请调低 tolerance 或检查 keyColor');

  const maxW = Math.max(...nonEmpty.map(f => f.bounds.w));
  const maxH = Math.max(...nonEmpty.map(f => f.bounds.h));
  const keepOriginalCell = align === 'none' && !frameWidth && !frameHeight;
  const cellW = frameWidth ?? (keepOriginalCell ? sliced.frames[0].srcCellW : maxW + padding * 2);
  const cellH = frameHeight ?? (keepOriginalCell ? sliced.frames[0].srcCellH : maxH + padding * 2);
  if (cellW > 2048 || cellH > 2048) throw Error(`目标单格尺寸太大（${cellW}×${cellH}），单格宽高不能超过 2048`);

  const availW = Math.max(1, cellW - (align === 'none' ? 0 : padding * 2));
  const availH = Math.max(1, cellH - (align === 'none' ? 0 : padding * 2));
  // 全局共享缩放比，保证所有动作帧人物比例一致
  const fitScale = Math.min(1, availW / maxW, availH / maxH);

  const count = sliced.frames.length;
  const outCols = columns ?? (sliced.mode === 'grid' && sliced.cols ? Math.min(count, sliced.cols) : count);
  const outRows = Math.ceil(count / outCols);
  const sheetW = outCols * cellW;
  const sheetH = outRows * cellH;
  if (sheetW > 4096 || sheetH > 4096) throw Error(`输出精灵表太大（${sheetW}×${sheetH}），宽高不能超过 4096`);

  const out = new Uint8Array(sheetW * sheetH * 4);
  const frameReport = [];

  for (let idx = 0; idx < count; idx++) {
    const f = sliced.frames[idx];
    const col = idx % outCols;
    const row = Math.floor(idx / outCols);
    if (f.empty) {
      frameReport.push({ index: idx, empty: true, width: 0, height: 0 });
      continue;
    }
    const dstW = Math.max(1, Math.round(f.bounds.w * fitScale));
    const dstH = Math.max(1, Math.round(f.bounds.h * fitScale));
    const block = resizeBlock(rgba, w, f.bounds, dstW, dstH, nearestScale);

    let ox;
    let oy;
    if (align === 'bottom-center') {
      ox = Math.round((cellW - dstW) / 2);
      oy = cellH - padding - dstH;
    } else if (align === 'center') {
      ox = Math.round((cellW - dstW) / 2);
      oy = Math.round((cellH - dstH) / 2);
    } else {
      ox = Math.round(f.bounds.localX * fitScale);
      oy = Math.round(f.bounds.localY * fitScale);
    }
    ox = Math.max(0, Math.min(cellW - dstW, ox));
    oy = Math.max(0, Math.min(cellH - dstH, oy));

    const baseX = col * cellW + ox;
    const baseY = row * cellH + oy;
    for (let y = 0; y < dstH; y++) {
      const srcRow = y * dstW * 4;
      const dstRow = ((baseY + y) * sheetW + baseX) * 4;
      out.set(block.subarray(srcRow, srcRow + dstW * 4), dstRow);
    }
    frameReport.push({
      index: idx,
      empty: false,
      width: dstW,
      height: dstH,
      x: ox,
      y: oy,
      bottom: oy + dstH
    });
  }

  return {
    rgba: out,
    width: sheetW,
    height: sheetH,
    frameWidth: cellW,
    frameHeight: cellH,
    cols: outCols,
    rows: outRows,
    fitScale: Number(fitScale.toFixed(4)),
    frames: frameReport
  };
}

async function decodeImageToRgba(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
  const dataUrl = `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
  const { browser, page } = await openBrowser(async b => ({ browser: b, page: await b.newPage() }));
  try {
    const raw = await page.evaluate(async url => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let binary = '';
      const step = 0x8000;
      for (let i = 0; i < data.length; i += step) {
        binary += String.fromCharCode(...data.subarray(i, i + step));
      }
      return { width: canvas.width, height: canvas.height, rgbaBase64: btoa(binary) };
    }, dataUrl);
    return { width: raw.width, height: raw.height, rgba: new Uint8Array(Buffer.from(raw.rgbaBase64, 'base64')) };
  } finally {
    await browser.close().catch(() => {});
  }
}

function defaultOutRel(rel) {
  const parsed = path.posix.parse(rel);
  const name = parsed.name.endsWith('.clean') ? parsed.name : `${parsed.name}.clean`;
  return parsed.dir ? `${parsed.dir}/${name}.png` : `${name}.png`;
}

// 离线清理外部/AI 2D 精灵图：纯色底抠图去溢色、可选 1× 像素格对齐、切帧与脚底统一打包
export async function cleanSprite(encodePng, {
  dir,
  file,
  out,
  keyColor = 'auto',
  tolerance = 42,
  clearHoles = true,
  despill = true,
  hardAlpha,
  removeSpecks = true,
  pixelGrid = false,
  slice,
  cols,
  rows,
  dropEmpty = false,
  frameWidth,
  frameHeight,
  align = 'bottom-center',
  padding,
  columns,
  credit = true
} = {}) {
  const source = resolveInside(dir, file, { mustExist: true });
  const outRel = out || defaultOutRel(source.rel);
  if (!/\.png$/i.test(outRel)) throw Error('输出文件必须以 .png 结尾');
  const target = resolveInside(dir, outRel);

  const keySpec = parseKeyColor(keyColor);
  if (typeof tolerance !== 'number' || Number.isNaN(tolerance) || tolerance < 0 || tolerance > 180) {
    throw Error('tolerance 必须是 0 到 180 之间的数字');
  }
  if (!['bottom-center', 'center', 'none'].includes(align)) {
    throw Error(`不支持的 align：${align}（可用 bottom-center、center、none）`);
  }
  if (cols !== undefined && (!Number.isInteger(cols) || cols < 1 || cols > 64)) throw Error('cols 必须是 1 到 64 之间的整数');
  if (rows !== undefined && (!Number.isInteger(rows) || rows < 1 || rows > 64)) throw Error('rows 必须是 1 到 64 之间的整数');
  if (columns !== undefined && (!Number.isInteger(columns) || columns < 1 || columns > 64)) throw Error('columns 必须是 1 到 64 之间的整数');
  if (frameWidth !== undefined && (!Number.isInteger(frameWidth) || frameWidth < 1 || frameWidth > 2048)) throw Error('frameWidth 必须是 1 到 2048 之间的整数');
  if (frameHeight !== undefined && (!Number.isInteger(frameHeight) || frameHeight < 1 || frameHeight > 2048)) throw Error('frameHeight 必须是 1 到 2048 之间的整数');
  if (pixelGrid !== false && pixelGrid !== true && (!Number.isInteger(pixelGrid) || pixelGrid < 2 || pixelGrid > 32)) {
    throw Error('pixelGrid 必须是布尔值或 2 到 32 之间的整数');
  }

  const isPixelMode = pixelGrid !== false;
  const useHardAlpha = hardAlpha ?? isPixelMode;
  const pad = padding ?? (isPixelMode ? 1 : 2);
  if (!Number.isInteger(pad) || pad < 0 || pad > 128) throw Error('padding 必须是 0 到 128 之间的整数');

  const decoded = await decodeImageToRgba(source.full);
  let { rgba, width, height } = decoded;
  const sourceWidth = width;
  const sourceHeight = height;

  // 1. 纯色底抠图、封闭孔洞清理与边缘去溢色
  const keyed = keyAndDespill(rgba, width, height, {
    keySpec,
    tolerance,
    clearHoles,
    despill,
    hardAlpha: useHardAlpha,
    removeSpecks
  });

  // 2. 真实 1× 像素网格对齐（可选）
  let gridInfo = { requested: isPixelMode, applied: false };
  if (isPixelMode) {
    const spec = typeof pixelGrid === 'number'
      ? { periodX: pixelGrid, periodY: pixelGrid, offsetX: 0, offsetY: 0 }
      : detectPixelGrid(rgba, width, height);
    if (spec) {
      const snapped = resamplePixelGrid(rgba, width, height, spec);
      rgba = snapped.rgba;
      width = snapped.width;
      height = snapped.height;
      gridInfo = { requested: true, applied: true, periodX: spec.periodX, periodY: spec.periodY, width, height };
    } else {
      gridInfo = { requested: true, applied: false, reason: '未检测到明显的放大像素网格，保留原始分辨率' };
    }
  }

  // 3. 切帧与统一脚底/居中打包
  const sliced = sliceFrames(rgba, width, height, { slice, cols, rows, dropEmpty });
  const packed = packFrames(rgba, width, height, sliced, {
    frameWidth,
    frameHeight,
    align,
    padding: pad,
    columns,
    nearestScale: useHardAlpha || gridInfo.applied
  });

  const png = encodePng(packed.width, packed.height, packed.rgba);
  fs.mkdirSync(path.dirname(target.full), { recursive: true });
  fs.writeFileSync(target.full, png);

  let creditUpdated = false;
  if (credit) {
    const note = typeof credit === 'string'
      ? credit
      : `${packed.frames.length} 帧 ${packed.frameWidth}×${packed.frameHeight}（${align}${keyed.applied ? `，抠除 ${keyed.keyColor}` : ''}${gridInfo.applied ? `，像素格 ${gridInfo.periodX}×${gridInfo.periodY}→1×` : ''}）`;
    creditUpdated = upsertCredit(target.root, target.rel, {
      name: path.basename(target.rel, '.png'),
      author: assetAuthor(target.root),
      license: 'CC0-1.0',
      source: `由 Wishplay sprite_clean 从 ${source.rel} 离线清理打包`,
      changes: note
    });
  }

  return {
    file: source.rel,
    out: target.rel,
    fullOut: target.full,
    sourceWidth,
    sourceHeight,
    width: packed.width,
    height: packed.height,
    frameWidth: packed.frameWidth,
    frameHeight: packed.frameHeight,
    cols: packed.cols,
    rows: packed.rows,
    sliceMode: sliced.mode,
    align,
    padding: pad,
    fitScale: packed.fitScale,
    keyed,
    pixelGrid: gridInfo,
    frames: packed.frames,
    bytes: png.length,
    creditUpdated
  };
}

export function describeSpriteClean(res) {
  const lines = [
    `已清理精灵图：${res.file}（${res.sourceWidth}×${res.sourceHeight}）→ ${res.out}（${res.width}×${res.height}，${res.cols}×${res.rows} 共 ${res.frames.length} 帧，单格 ${res.frameWidth}×${res.frameHeight}，${res.bytes} 字节）`
  ];
  if (res.keyed.applied) {
    const extra = [
      res.keyed.holePixels ? `封闭镂空 ${res.keyed.holePixels} 像素` : '',
      res.keyed.despilledPixels ? `去溢色/修边 ${res.keyed.despilledPixels} 像素` : '',
      res.keyed.speckPixels ? `清噪点 ${res.keyed.speckPixels} 像素` : ''
    ].filter(Boolean);
    lines.push(`- 抠图：已抠除背景 ${res.keyed.keyColor}（清透 ${res.keyed.removedPixels} 像素${extra.length ? `，${extra.join('，')}` : ''}）`);
  } else {
    const reasonText = res.keyed.reason === 'already-transparent'
      ? '原图已是透明底，跳过抠图'
      : res.keyed.reason === 'disabled'
        ? '已关闭抠图'
        : '未检测到均匀纯色边框，跳过自动抠图（如需强制抠图请指定 keyColor）';
    lines.push(`- 抠图：${reasonText}`);
  }
  if (res.pixelGrid.requested) {
    lines.push(res.pixelGrid.applied
      ? `- 像素格对齐：已按 ${res.pixelGrid.periodX}×${res.pixelGrid.periodY} 还原为真实 1× 像素画（${res.pixelGrid.width}×${res.pixelGrid.height}）`
      : `- 像素格对齐：${res.pixelGrid.reason}`);
  }
  lines.push(`- 切帧与对齐：模式 ${res.sliceMode}，锚点 ${res.align}，留白 ${res.padding}px${res.fitScale < 1 ? `，全局等比缩放 ${(res.fitScale * 100).toFixed(1)}%` : ''}`);
  if (res.creditUpdated) lines.push('- 已同步登记到 credits.json');
  lines.push('提示：建议随后用 sprite_inspect 查看编号与连续帧效果，确认造型细节与边缘干净。');
  return lines.join('\n');
}
