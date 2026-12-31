// 2D 像素素材与截图拼图无头工具：
// - makeSprite：纯 JS（借助 fflate）把像素字符矩阵写为标准 RGBA PNG，零外部依赖
// - inspectSprite：复用无头浏览器离屏画布，给精灵图/图块表放大标号、检测跨格溢出与动作帧对齐
// - cleanSprite：离线清理 AI/外部 2D 精灵图（纯色底抠图去溢色、1× 像素格对齐、切帧与脚底统一打包）
// - makeContactSheet：把多张试玩截图拼成一张带标题的网格图，减少看图次数
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zlibSync } from 'fflate';
import { openBrowser } from '../checks/play.js';
import { assetAuthor, resolveInside, upsertCredit } from './path.js';
import { cleanSprite as cleanSpriteCore, describeSpriteClean } from './sprite-clean.js';

export { describeSpriteClean };
export function cleanSprite(options) {
  return cleanSpriteCore(encodePng, options);
}

// 标准 PNG CRC32 表
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function encodePng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter: None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const compressed = Buffer.from(zlibSync(raw, { level: 6 }));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function parseColor(value) {
  if (value === null || value === undefined || value === '' || value === 'transparent') return [0, 0, 0, 0];
  if (typeof value !== 'string') throw Error(`颜色格式不对：${value}`);
  const hex = value.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3,4}$/i.test(hex)) {
    const [r, g, b, a = 255] = hex.split('').map(ch => parseInt(ch + ch, 16));
    return [r, g, b, a];
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 255];
  }
  if (/^[0-9a-f]{8}$/i.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), parseInt(hex.slice(6, 8), 16)];
  }
  throw Error(`颜色格式不对（请用 #RRGGBB、#RRGGBBAA 或 transparent）：${value}`);
}

// 用调色板和字符矩阵生成单帧或多帧 PNG 精灵表
export function makeSprite({ dir, file, palette, frames, scale = 1, spacing = 0, credit = true } = {}) {
  if (!/\.png$/i.test(file ?? '')) throw Error('输出文件必须以 .png 结尾');
  if (!palette || typeof palette !== 'object' || Array.isArray(palette)) throw Error('palette 必须是字符到颜色的映射对象');
  if (!Array.isArray(frames) || !frames.length) throw Error('frames 不能为空');
  if (!Number.isInteger(scale) || scale < 1 || scale > 16) throw Error('scale 必须是 1 到 16 之间的整数');
  if (!Number.isInteger(spacing) || spacing < 0 || spacing > 64) throw Error('spacing 必须是 0 到 64 之间的整数');

  // 支持单帧（字符串数组）或多帧（二维字符串数组）
  const normalizedFrames = typeof frames[0] === 'string' ? [frames] : frames;
  const frameHeight = normalizedFrames[0]?.length ?? 0;
  const frameWidth = normalizedFrames[0]?.[0]?.length ?? 0;
  if (!frameWidth || !frameHeight) throw Error('每一帧至少要有 1 行 1 列像素');
  for (let i = 0; i < normalizedFrames.length; i++) {
    const frame = normalizedFrames[i];
    if (!Array.isArray(frame) || frame.length !== frameHeight) throw Error(`第 ${i + 1} 帧高度和其他帧不一致`);
    for (let y = 0; y < frame.length; y++) {
      if (typeof frame[y] !== 'string' || frame[y].length !== frameWidth) {
        throw Error(`第 ${i + 1} 帧第 ${y + 1} 行宽度不对，应该是 ${frameWidth}`);
      }
    }
  }

  const scaledW = frameWidth * scale;
  const scaledH = frameHeight * scale;
  const totalW = normalizedFrames.length * scaledW + (normalizedFrames.length - 1) * spacing;
  const totalH = scaledH;
  if (totalW > 2048 || totalH > 2048) throw Error(`生成的图片太大（${totalW}×${totalH}），宽高不能超过 2048`);

  const colors = Object.fromEntries(Object.entries(palette).map(([key, value]) => [key, parseColor(value)]));
  const rgba = new Uint8Array(totalW * totalH * 4);
  for (let f = 0; f < normalizedFrames.length; f++) {
    const ox = f * (scaledW + spacing);
    const frame = normalizedFrames[f];
    for (let y = 0; y < frameHeight; y++) {
      for (let x = 0; x < frameWidth; x++) {
        const ch = frame[y][x];
        const color = colors[ch];
        if (!color) {
          if (ch === '.' || ch === ' ') continue;
          throw Error(`调色板里没有定义字符 ${JSON.stringify(ch)}`);
        }
        const [r, g, b, a] = color;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const idx = ((y * scale + dy) * totalW + (ox + x * scale + dx)) * 4;
            rgba[idx] = r;
            rgba[idx + 1] = g;
            rgba[idx + 2] = b;
            rgba[idx + 3] = a;
          }
        }
      }
    }
  }

  const target = resolveInside(dir, file);
  const png = encodePng(totalW, totalH, rgba);
  fs.mkdirSync(path.dirname(target.full), { recursive: true });
  fs.writeFileSync(target.full, png);

  let creditUpdated = false;
  if (credit) {
    const note = typeof credit === 'string' ? credit : `${normalizedFrames.length} 帧 ${scaledW}×${scaledH} 像素图`;
    creditUpdated = upsertCredit(target.root, target.rel, {
      name: path.basename(target.rel, '.png'),
      author: assetAuthor(target.root),
      license: 'CC0-1.0',
      source: 'local',
      changes: `由 sprite_make 绘制：${note}`
    });
  }
  return {
    file: target.full,
    rel: target.rel,
    width: totalW,
    height: totalH,
    frameWidth: scaledW,
    frameHeight: scaledH,
    frames: normalizedFrames.length,
    bytes: png.length,
    creditUpdated
  };
}

// 挑基准值：出现次数最多的值（至少 2 次）优先；否则 2 帧时取第 1 帧，3 帧以上取中位数
function referenceOf(values) {
  if (!values.length) return null;
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked[0][1] >= 2 && (ranked.length === 1 || ranked[0][1] > ranked[1][1])) return ranked[0][0];
  if (values.length === 2) return values[0];
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

function round1(n) {
  return Number(n.toFixed(1));
}

function analyzeAnimation(anim, metricsMap) {
  const frames = anim.frames.map((frame, index) => {
    const m = metricsMap.get(frame);
    return { index, frame, ...m };
  });
  const solid = frames.filter(f => !f.empty);
  const refBottom = referenceOf(solid.map(f => f.bottom));
  const refHeight = referenceOf(solid.map(f => f.height));
  const refOffsetX = referenceOf(solid.map(f => f.offsetX));
  const hints = [];

  for (const f of frames) {
    const tag = `第 ${f.index + 1} 帧（#${f.frame}）`;
    if (f.empty) {
      hints.push(`${tag}是空白帧`);
      continue;
    }
    const diffBottom = round1(f.bottom - refBottom);
    if (Math.abs(diffBottom) >= 1) {
      hints.push(`${tag}脚底${diffBottom < 0 ? '偏高' : '偏低'} ${Math.abs(diffBottom)} 像素（底边 ${f.bottom}，参考 ${refBottom}）`);
    }
    const diffHeight = round1(f.height - refHeight);
    if (Math.abs(diffHeight) >= 2) {
      hints.push(`${tag}高度${diffHeight > 0 ? '偏高' : '偏矮'} ${Math.abs(diffHeight)} 像素（高度 ${f.height}，参考 ${refHeight}）`);
    }
    const diffX = round1(f.offsetX - refOffsetX);
    if (Math.abs(diffX) >= 2) {
      hints.push(`${tag}左右偏移差 ${diffX > 0 ? '+' : ''}${diffX} 像素（偏移 ${f.offsetX}，参考 ${refOffsetX}）`);
    }
    if (f.semiTransparent > 0) {
      hints.push(`${tag}有 ${f.semiTransparent} 个半透明像素`);
    }
  }
  return {
    name: anim.name,
    reference: { bottom: refBottom, height: refHeight, offsetX: refOffsetX },
    frames,
    hints
  };
}

// 用断网无头浏览器的离屏画布，给图块表放大并标上编号；传入 animations 时同步做动作帧测量并生成带共同脚底参考线的连续帧预览图（不改原图）
export async function inspectSprite({ dir, file, tileWidth = 16, tileHeight = tileWidth, start = 0, scale = 4, animations, out } = {}) {
  if (!Number.isInteger(tileWidth) || tileWidth < 1 || tileWidth > 512) throw Error('tileWidth 必须是 1 到 512 之间的整数');
  if (!Number.isInteger(tileHeight) || tileHeight < 1 || tileHeight > 512) throw Error('tileHeight 必须是 1 到 512 之间的整数');
  if (!Number.isInteger(scale) || scale < 1 || scale > 10) throw Error('scale 必须是 1 到 10 之间的整数');
  if (animations !== undefined) {
    if (!Array.isArray(animations)) throw Error('animations 必须是动作数组');
    for (const anim of animations) {
      if (!anim || typeof anim.name !== 'string' || !anim.name.trim()) throw Error('每个动作都要写名称 name');
      if (!Array.isArray(anim.frames) || !anim.frames.length || anim.frames.some(n => !Number.isInteger(n))) {
        throw Error(`动作 ${anim.name} 的 frames 必须是至少包含 1 个整数编号的数组`);
      }
    }
  }

  const source = resolveInside(dir, file, { mustExist: true });
  const ext = path.extname(source.full).slice(1).toLowerCase();
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
  const dataUrl = `data:${mime};base64,${fs.readFileSync(source.full).toString('base64')}`;

  const { browser, page } = await openBrowser(async b => ({ browser: b, page: await b.newPage() }));
  let raw;
  try {
    const first = await page.evaluate(async ({ dataUrl, tileWidth, tileHeight, start, scale }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const cols = Math.floor(img.naturalWidth / tileWidth);
      const rows = Math.floor(img.naturalHeight / tileHeight);
      if (!cols || !rows) throw Error(`图片尺寸 ${img.naturalWidth}×${img.naturalHeight} 小于单格 ${tileWidth}×${tileHeight}`);
      const padTop = 16;
      const gap = 6;
      const cellW = tileWidth * scale;
      const cellH = tileHeight * scale;
      const sheetW = Math.min(4096, cols * (cellW + gap) + gap);
      const sheetH = Math.min(4096, rows * (cellH + padTop + gap) + gap);

      const probe = document.createElement('canvas');
      probe.width = img.naturalWidth;
      probe.height = img.naturalHeight;
      const pctx = probe.getContext('2d', { willReadFrequently: true });
      pctx.drawImage(img, 0, 0);

      const canvas = document.createElement('canvas');
      canvas.width = sheetW;
      canvas.height = sheetH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#36463f';
      ctx.fillRect(0, 0, sheetW, sheetH);
      ctx.imageSmoothingEnabled = false;
      ctx.font = 'bold 12px monospace';
      ctx.textBaseline = 'top';

      const nonEmpty = [];
      const metrics = [];
      const borders = [];
      const halfW = (tileWidth - 1) / 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const id = start + r * cols + c;
          const pixels = pctx.getImageData(c * tileWidth, r * tileHeight, tileWidth, tileHeight).data;
          let minX = tileWidth, maxX = -1, minY = tileHeight, maxY = -1;
          let semiTransparent = 0;
          const topEdge = new Uint8Array(tileWidth);
          const bottomEdge = new Uint8Array(tileWidth);
          const leftEdge = new Uint8Array(tileHeight);
          const rightEdge = new Uint8Array(tileHeight);
          for (let y = 0; y < tileHeight; y++) {
            for (let x = 0; x < tileWidth; x++) {
              const alpha = pixels[(y * tileWidth + x) * 4 + 3];
              if (alpha > 0) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                if (alpha < 255) semiTransparent += 1;
                if (y === 0) topEdge[x] = 1;
                if (y === tileHeight - 1) bottomEdge[x] = 1;
                if (x === 0) leftEdge[y] = 1;
                if (x === tileWidth - 1) rightEdge[y] = 1;
              }
            }
          }
          borders.push({ id, topEdge, bottomEdge, leftEdge, rightEdge });
          const visible = maxX >= 0;
          if (visible) nonEmpty.push(id);
          metrics.push(visible ? {
            id,
            col: c,
            row: r,
            empty: false,
            bottom: maxY + 1,
            height: maxY - minY + 1,
            offsetX: Number((((minX + maxX) / 2) - halfW).toFixed(1)),
            semiTransparent
          } : {
            id,
            col: c,
            row: r,
            empty: true,
            bottom: null,
            height: 0,
            offsetX: null,
            semiTransparent: 0
          });
          const x = gap + c * (cellW + gap);
          const y = gap + r * (cellH + padTop + gap);
          ctx.fillStyle = visible ? '#1f2924' : '#2b3631';
          ctx.fillRect(x, y + padTop, cellW, cellH);
          ctx.drawImage(img, c * tileWidth, r * tileHeight, tileWidth, tileHeight, x, y + padTop, cellW, cellH);
          ctx.fillStyle = visible ? '#ffffff' : '#94a39c';
          ctx.fillText(String(id), x + 2, y + 2);
        }
      }
      // 跨格边界接触检测：相邻两格交界线上同一坐标均有不透明像素，提示可能存在肢体或特效越界
      const spills = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cur = borders[r * cols + c];
          if (c + 1 < cols) {
            const right = borders[r * cols + c + 1];
            let touch = 0;
            for (let y = 0; y < tileHeight; y++) if (cur.rightEdge[y] && right.leftEdge[y]) touch += 1;
            if (touch > 0) spills.push({ between: [cur.id, right.id], edge: 'right-left', pixels: touch });
          }
          if (r + 1 < rows) {
            const below = borders[(r + 1) * cols + c];
            let touch = 0;
            for (let x = 0; x < tileWidth; x++) if (cur.bottomEdge[x] && below.topEdge[x]) touch += 1;
            if (touch > 0) spills.push({ between: [cur.id, below.id], edge: 'bottom-top', pixels: touch });
          }
        }
      }
      return {
        width: img.naturalWidth,
        height: img.naturalHeight,
        cols,
        rows,
        total: cols * rows,
        nonEmpty,
        spills,
        metrics,
        png: canvas.toDataURL('image/png').split(',')[1]
      };
    }, { dataUrl, tileWidth, tileHeight, start, scale });

    // 校验动作帧编号并做统计分析
    let analyzed = null;
    let previewPng = null;
    if (animations?.length) {
      const metricsMap = new Map(first.metrics.map(m => [m.id, m]));
      const maxId = start + first.total - 1;
      for (const anim of animations) {
        for (const id of anim.frames) {
          if (!metricsMap.has(id)) throw Error(`动作 ${anim.name} 里的帧 ${id} 超出范围（${start} 到 ${maxId}）`);
        }
      }
      analyzed = animations.map(anim => analyzeAnimation(anim, metricsMap));

      // 按格子原位排成一行，画共同脚底参考线，不自动对齐，免得把抖动藏起来
      const rowsSpec = analyzed.map(({ name, reference, frames }) => ({
        name,
        refBottom: reference.bottom,
        frames: frames.map(({ frame, col, row, empty }) => ({ frame, col, row, empty }))
      }));
      previewPng = await page.evaluate(async ({ dataUrl, tileWidth, tileHeight, scale, rowsSpec }) => {
        const img = new Image();
        img.src = dataUrl;
        await img.decode();
        const cellW = tileWidth * scale;
        const cellH = tileHeight * scale;
        const gap = 8;
        const labelH = 22;
        const frameTagH = 16;
        const maxCols = Math.max(...rowsSpec.map(r => r.frames.length));
        const canvas = document.createElement('canvas');
        const measureCtx = canvas.getContext('2d');
        measureCtx.font = 'bold 13px sans-serif';
        const titles = rowsSpec.map(r => `${r.name}${r.refBottom !== null ? `（参考脚底 y=${r.refBottom}）` : '（全部空白）'}`);
        const maxTitleW = Math.max(...titles.map(t => Math.ceil(measureCtx.measureText(t).width)));
        canvas.width = Math.min(4096, Math.max(gap + maxCols * (cellW + gap), maxTitleW + gap * 2));
        canvas.height = Math.min(4096, gap + rowsSpec.length * (labelH + frameTagH + cellH + gap * 2));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#24292f';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = false;

        let y = gap;
        for (let rIdx = 0; rIdx < rowsSpec.length; rIdx++) {
          const row = rowsSpec[rIdx];
          ctx.fillStyle = '#f0f6fc';
          ctx.font = 'bold 13px sans-serif';
          ctx.textBaseline = 'top';
          ctx.fillText(titles[rIdx], gap, y);
          y += labelH;

          const rowTop = y + frameTagH;
          ctx.font = 'bold 11px monospace';
          for (let i = 0; i < row.frames.length; i++) {
            const f = row.frames[i];
            const x = gap + i * (cellW + gap);
            ctx.fillStyle = f.empty ? '#30363d' : '#161b22';
            ctx.fillRect(x, rowTop, cellW, cellH);
            ctx.strokeStyle = '#3b434b';
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, rowTop + 0.5, cellW - 1, cellH - 1);
            ctx.drawImage(img, f.col * tileWidth, f.row * tileHeight, tileWidth, tileHeight, x, rowTop, cellW, cellH);
            ctx.fillStyle = f.empty ? '#8b949e' : '#c9d1d9';
            ctx.fillText(f.empty ? `#${f.frame} 空` : `#${f.frame}`, x + 2, y + 2);
          }

          // 贯穿整行的共同脚底参考线
          if (row.refBottom !== null) {
            const lineY = rowTop + row.refBottom * scale - 0.5;
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 85, 85, 0.9)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(gap, lineY);
            ctx.lineTo(gap + row.frames.length * (cellW + gap) - gap, lineY);
            ctx.stroke();
            ctx.restore();
          }
          y = rowTop + cellH + gap * 2;
        }
        return canvas.toDataURL('image/png').split(',')[1];
      }, { dataUrl, tileWidth, tileHeight, scale, rowsSpec });
    }
    raw = { ...first, analyzed, previewPng };
  } finally {
    await browser.close().catch(() => {});
  }

  const outFile = out ? path.resolve(out) : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-sprite-')), 'index.png');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.from(raw.png, 'base64'));

  let previewFile = null;
  if (raw.previewPng) {
    const parsed = path.parse(outFile);
    previewFile = path.join(parsed.dir, `${parsed.name}-animations.png`);
    fs.writeFileSync(previewFile, Buffer.from(raw.previewPng, 'base64'));
  }

  return {
    file: source.rel,
    width: raw.width,
    height: raw.height,
    tileWidth,
    tileHeight,
    cols: raw.cols,
    rows: raw.rows,
    total: raw.total,
    nonEmpty: raw.nonEmpty,
    spills: raw.spills,
    outFile,
    ...(raw.analyzed && { animations: raw.analyzed, previewFile })
  };
}

export function describeSpriteInspect(res) {
  const lines = [
    `图块表 ${res.file}（${res.width}×${res.height}）：按 ${res.tileWidth}×${res.tileHeight} 切成 ${res.cols}×${res.rows} 共 ${res.total} 格，其中 ${res.nonEmpty.length} 格有画面。`,
    `索引图在 ${res.outFile}`
  ];
  if (res.spills?.length) {
    const shown = res.spills.slice(0, 8).map(s => `#${s.between[0]}↔#${s.between[1]}（${s.edge === 'right-left' ? '左右' : '上下'}相邻边接触 ${s.pixels} 像素）`).join('、');
    const extra = res.spills.length > 8 ? ` 等共 ${res.spills.length} 处` : '';
    lines.push(`跨格边界接触提示：${shown}${extra}。如为精灵动作表可能存在跨格溢出（无缝平铺地砖可忽略）。`);
  }
  if (res.animations?.length) {
    lines.push(`动作连续帧预览在 ${res.previewFile}（按格子原位排列，红线为参考脚底，仅作提示不算失败）`);
    for (const anim of res.animations) {
      lines.push(`动作 ${anim.name}（参考脚底 ${anim.reference.bottom ?? '-'}，高度 ${anim.reference.height ?? '-'}，左右偏移 ${anim.reference.offsetX ?? '-'}）：`);
      for (const f of anim.frames) {
        lines.push(f.empty
          ? `    第 ${f.index + 1} 帧（#${f.frame}）：空白帧`
          : `    第 ${f.index + 1} 帧（#${f.frame}）：脚底 ${f.bottom}，高度 ${f.height}，左右偏移 ${f.offsetX}，半透明像素 ${f.semiTransparent}`);
      }
      if (anim.hints.length) {
        for (const hint of anim.hints) lines.push(`    提示：${hint}`);
      } else {
        lines.push('    没有发现对齐或半透明异常。');
      }
    }
    lines.push('说明：以上仅为像素边界数值测量，无法替代看图确认造型结构、色彩与动作顺滑度。');
  }
  return lines.join('\n');
}

// 把多张截图拼成一张带编号和标题的图（JPEG），方便智能体一次看全或发给手机用户。
// 从左往右排，一行放不下就换行，手机和电脑的截图混在一起也不会留出大片空白
export async function makeContactSheet(shots, outFile, { maxWidth = 1310, maxCellWidth = 640 } = {}) {
  if (!shots.length) return null;
  const items = shots.map(({ name, file }, index) => {
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
    return {
      label: `${String(index + 1).padStart(2, '0')} ${name}`,
      dataUrl: `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`
    };
  });
  const { browser, page } = await openBrowser(async b => ({ browser: b, page: await b.newPage() }));
  let jpeg;
  try {
    jpeg = await page.evaluate(async ({ items, maxWidth, maxCellWidth }) => {
      const loaded = await Promise.all(items.map(async item => {
        const img = new Image();
        img.src = item.dataUrl;
        await img.decode();
        const ratio = Math.min(1, maxCellWidth / img.naturalWidth);
        return { label: item.label, img, w: Math.round(img.naturalWidth * ratio), h: Math.round(img.naturalHeight * ratio) };
      }));
      const titleH = 26;
      const gap = 10;
      let [x, y, tallest, widest] = [gap, gap, 0, 0];
      for (const cell of loaded) {
        if (x > gap && x + cell.w + gap > maxWidth) {
          x = gap;
          y += tallest + titleH + gap;
          tallest = 0;
        }
        Object.assign(cell, { x, y });
        x += cell.w + gap;
        tallest = Math.max(tallest, cell.h);
        widest = Math.max(widest, x);
      }
      const canvas = document.createElement('canvas');
      canvas.width = widest;
      canvas.height = y + tallest + titleH + gap;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#24292f';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = 'bold 14px sans-serif';
      ctx.textBaseline = 'middle';
      for (const { label, img, x, y, w, h } of loaded) {
        ctx.fillStyle = '#11161b';
        ctx.fillRect(x, y, w, titleH + h);
        ctx.fillStyle = '#f0f6fc';
        let text = label;
        while (text.length > 1 && ctx.measureText(text).width > w - 16) text = `${text.replace(/…$/, '').slice(0, -1)}…`;
        ctx.fillText(text, x + 8, y + titleH / 2);
        ctx.drawImage(img, x, y + titleH, w, h);
      }
      return canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
    }, { items, maxWidth, maxCellWidth });
  } finally {
    await browser.close().catch(() => {});
  }
  const target = path.resolve(outFile);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, Buffer.from(jpeg, 'base64'));
  return target;
}
