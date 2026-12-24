// 2D 像素素材与截图拼图无头工具：
// - makeSprite：纯 JS（借助 fflate）把像素字符矩阵写为标准 RGBA PNG，零外部依赖
// - inspectSprite：复用无头浏览器离屏画布，给精灵图/图块表放大标号，替代临时 Python/Pillow 脚本
// - makeContactSheet：把多张试玩截图拼成一张带标题的网格图，减少看图次数
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zlibSync } from 'fflate';
import { openBrowser } from '../checks/play.js';
import { resolveInside, upsertCredit } from './path.js';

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
    const [r, g, b, a = 'f'] = hex.split('').map(ch => parseInt(ch + ch, 16));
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
      author: 'Wishplay',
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

// 用断网无头浏览器的离屏画布，给图块表放大并标上编号
export async function inspectSprite({ dir, file, tileWidth = 16, tileHeight = tileWidth, start = 0, scale = 4, out } = {}) {
  if (!Number.isInteger(tileWidth) || tileWidth < 1 || tileWidth > 512) throw Error('tileWidth 必须是 1 到 512 之间的整数');
  if (!Number.isInteger(tileHeight) || tileHeight < 1 || tileHeight > 512) throw Error('tileHeight 必须是 1 到 512 之间的整数');
  if (!Number.isInteger(scale) || scale < 1 || scale > 10) throw Error('scale 必须是 1 到 10 之间的整数');
  const source = resolveInside(dir, file, { mustExist: true });
  const ext = path.extname(source.full).slice(1).toLowerCase();
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
  const dataUrl = `data:${mime};base64,${fs.readFileSync(source.full).toString('base64')}`;

  const result = await openBrowser(async browser => {
    try {
      const page = await browser.newPage();
      return await page.evaluate(async ({ dataUrl, tileWidth, tileHeight, start, scale }) => {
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
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const id = start + r * cols + c;
            const pixels = pctx.getImageData(c * tileWidth, r * tileHeight, tileWidth, tileHeight).data;
            let visible = false;
            for (let i = 3; i < pixels.length; i += 4) {
              if (pixels[i] > 0) { visible = true; break; }
            }
            if (visible) nonEmpty.push(id);
            const x = gap + c * (cellW + gap);
            const y = gap + r * (cellH + padTop + gap);
            ctx.fillStyle = visible ? '#1f2924' : '#2b3631';
            ctx.fillRect(x, y + padTop, cellW, cellH);
            ctx.drawImage(img, c * tileWidth, r * tileHeight, tileWidth, tileHeight, x, y + padTop, cellW, cellH);
            ctx.fillStyle = visible ? '#ffffff' : '#94a39c';
            ctx.fillText(String(id), x + 2, y + 2);
          }
        }
        return {
          width: img.naturalWidth,
          height: img.naturalHeight,
          cols,
          rows,
          total: cols * rows,
          nonEmpty,
          png: canvas.toDataURL('image/png').split(',')[1]
        };
      }, { dataUrl, tileWidth, tileHeight, start, scale });
    } finally {
      await browser.close();
    }
  });

  const outFile = out ? path.resolve(out) : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-sprite-')), 'index.png');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.from(result.png, 'base64'));
  return {
    file: source.rel,
    width: result.width,
    height: result.height,
    tileWidth,
    tileHeight,
    cols: result.cols,
    rows: result.rows,
    total: result.total,
    nonEmpty: result.nonEmpty,
    outFile
  };
}

// 把多张截图拼成一张带编号和标题的网格图（JPEG），方便智能体一次看全或发给手机用户
export async function makeContactSheet(shots, outFile, { columns = 2, maxCellWidth = 640 } = {}) {
  if (!shots.length) return null;
  const items = shots.map(({ name, file }, index) => {
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
    return {
      label: `${String(index + 1).padStart(2, '0')} ${name}`,
      dataUrl: `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`
    };
  });
  const cols = Math.max(1, Math.min(columns, items.length));
  const jpeg = await openBrowser(async browser => {
    try {
      const page = await browser.newPage();
      return await page.evaluate(async ({ items, cols, maxCellWidth }) => {
        const loaded = await Promise.all(items.map(async item => {
          const img = new Image();
          img.src = item.dataUrl;
          await img.decode();
          const ratio = Math.min(1, maxCellWidth / img.naturalWidth);
          return { label: item.label, img, w: Math.round(img.naturalWidth * ratio), h: Math.round(img.naturalHeight * ratio) };
        }));
        const cellW = Math.max(...loaded.map(x => x.w));
        const cellH = Math.max(...loaded.map(x => x.h));
        const titleH = 26;
        const gap = 10;
        const rows = Math.ceil(loaded.length / cols);
        const canvas = document.createElement('canvas');
        canvas.width = cols * (cellW + gap) + gap;
        canvas.height = rows * (cellH + titleH + gap) + gap;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#24292f';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.font = 'bold 14px sans-serif';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < loaded.length; i++) {
          const { label, img, w, h } = loaded[i];
          const x = gap + (i % cols) * (cellW + gap);
          const y = gap + Math.floor(i / cols) * (cellH + titleH + gap);
          ctx.fillStyle = '#11161b';
          ctx.fillRect(x, y, cellW, titleH + cellH);
          ctx.fillStyle = '#f0f6fc';
          ctx.fillText(label.slice(0, 48), x + 8, y + titleH / 2);
          const ox = x + Math.floor((cellW - w) / 2);
          const oy = y + titleH + Math.floor((cellH - h) / 2);
          ctx.drawImage(img, ox, oy, w, h);
        }
        return canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
      }, { items, cols, maxCellWidth });
    } finally {
      await browser.close();
    }
  });
  const target = path.resolve(outFile);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, Buffer.from(jpeg, 'base64'));
  return target;
}
