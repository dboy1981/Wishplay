// 3D 模型无头工具：结构检查、断网多角度渲染体检、2D 卡面定妆照导出，以及自动合并、减面、压缩与多档 LOD 生成。
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join, meshopt, prune, quantize, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { atMost, openBrowser } from '../checks/play.js';
import { assetAuthor, resolveInside, upsertCredit } from './path.js';

const threeRoot = fileURLToPath(new URL('../../templates/3d/vendor/three/', import.meta.url));
const allowedThreeFiles = new Set([
  'three.core.js',
  'three.module.js',
  'addons/loaders/GLTFLoader.js',
  'addons/utils/BufferGeometryUtils.js',
  'addons/utils/SkeletonUtils.js',
  'addons/libs/meshopt_decoder.module.js'
]);
const defaultAngles = ['front', 'back', 'left', 'right', 'iso', 'closeup'];
const allowedAngles = new Set(defaultAngles);

let meshoptReady;
function ensureMeshopt() {
  meshoptReady ??= Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  return meshoptReady;
}

const silentLogger = new Logger(Logger.Verbosity.SILENT);

async function createIO() {
  await ensureMeshopt();
  return new NodeIO()
    .setLogger(silentLogger)
    .registerExtensions([...KHRONOS_EXTENSIONS, EXTMeshoptCompression])
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder
    });
}

function assertModelExt(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  if (ext !== '.glb' && ext !== '.gltf') throw Error(`只支持 .glb 或 .gltf 模型文件：${relPath}`);
  return ext;
}

// 解析 glTF/GLB 的原始 JSON 头，在真正加载前先识别外部引用与越界路径
function readRawGltfJson(fullPath, ext) {
  const buf = fs.readFileSync(fullPath);
  if (ext === '.gltf') return { json: JSON.parse(buf.toString('utf8')), bytes: buf.length };
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw Error('不是有效的 GLB 文件（缺少 glTF 文件头）');
  const version = buf.readUInt32LE(4);
  if (version !== 2) throw Error(`不支持的 GLB 版本：${version}（仅支持 glTF 2.0）`);
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a || 20 + chunkLen > buf.length) throw Error('GLB JSON 块损坏或不完整');
  return { json: JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8')), bytes: buf.length };
}

function inspectExternalUris(json, dir, modelRel) {
  const baseDir = path.posix.dirname(modelRel);
  const externalUris = [];
  const unsafeUris = [];
  const check = (uri, kind) => {
    if (!uri || /^data:/i.test(uri)) return;
    externalUris.push({ kind, uri });
    if (/^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.startsWith('//') || path.isAbsolute(uri) || uri.includes('\\')) {
      unsafeUris.push(`${kind} 引用了远程或绝对路径：${uri}`);
      return;
    }
    const joined = baseDir === '.' ? uri : `${baseDir}/${uri}`;
    try {
      resolveInside(dir, path.posix.normalize(joined), { mustExist: true });
    } catch (error) {
      unsafeUris.push(`${kind} 引用的外部文件不可用（${uri}）：${error.message}`);
    }
  };
  for (const buffer of json.buffers ?? []) check(buffer.uri, 'buffer');
  for (const image of json.images ?? []) check(image.uri, 'image');
  return { externalUris, unsafeUris };
}

// 4×4 列主序矩阵乘法与点变换，用来精确计算节点层级后的世界包围盒
function mulMat4(a, b) {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col += 1) {
    const c = col * 4;
    for (let row = 0; row < 4; row += 1) {
      out[c + row] = a[row] * b[c] + a[4 + row] * b[c + 1] + a[8 + row] * b[c + 2] + a[12 + row] * b[c + 3];
    }
  }
  return out;
}

function nodeLocalMatrix(node) {
  const mat = node.getMatrix();
  if (mat) return Float64Array.from(mat);
  const [tx, ty, tz] = node.getTranslation();
  const [qx, qy, qz, qw] = node.getRotation();
  const [sx, sy, sz] = node.getScale();
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return Float64Array.from([
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1
  ]);
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14]
  ];
}

function primitiveTriangles(prim) {
  const mode = prim.getMode();
  const indices = prim.getIndices();
  const pos = prim.getAttribute('POSITION');
  const count = indices ? indices.getCount() : (pos ? pos.getCount() : 0);
  if (mode === 4) return Math.floor(count / 3); // TRIANGLES
  if (mode === 5 || mode === 6) return Math.max(0, count - 2); // TRIANGLE_STRIP / FAN
  return 0;
}

const round3 = value => Number(value.toFixed(3));

// 统计 glTF Document 的静态几何、材质、贴图、骨骼、动画、节点与世界包围盒
function analyzeDocument(doc) {
  const root = doc.getRoot();
  const meshes = root.listMeshes();
  const materials = root.listMaterials();
  const textures = root.listTextures().map((tex, index) => {
    const size = tex.getSize();
    const img = tex.getImage();
    return {
      name: tex.getName() || `texture_${index}`,
      mimeType: tex.getMimeType() || 'unknown',
      width: size ? size[0] : null,
      height: size ? size[1] : null,
      bytes: img ? img.byteLength : 0
    };
  });
  const skins = root.listSkins();
  const jointSet = new Set();
  for (const skin of skins) for (const joint of skin.listJoints()) jointSet.add(joint);

  const animations = root.listAnimations().map((anim, index) => {
    let duration = 0;
    for (const sampler of anim.listSamplers()) {
      const input = sampler.getInput();
      const max = input?.getMax([])?.[0];
      if (Number.isFinite(max) && max > duration) duration = max;
    }
    return {
      name: anim.getName() || `animation_${index}`,
      duration: round3(duration),
      channels: anim.listChannels().length
    };
  });

  const nodes = root.listNodes();
  const namedNodes = nodes.map(n => n.getName()).filter(Boolean);

  let primitives = 0;
  let triangles = 0;
  let vertices = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const identity = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  const visitMesh = (mesh, worldMat) => {
    for (const prim of mesh.listPrimitives()) {
      primitives += 1;
      triangles += primitiveTriangles(prim);
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      vertices += pos.getCount();
      const pMin = pos.getMinNormalized([]);
      const pMax = pos.getMaxNormalized([]);
      if (pMin.length === 3 && pMax.length === 3) {
        for (const x of [pMin[0], pMax[0]]) {
          for (const y of [pMin[1], pMax[1]]) {
            for (const z of [pMin[2], pMax[2]]) {
              const pt = transformPoint(worldMat, x, y, z);
              for (let i = 0; i < 3; i += 1) {
                if (pt[i] < min[i]) min[i] = pt[i];
                if (pt[i] > max[i]) max[i] = pt[i];
              }
            }
          }
        }
      }
    }
  };

  const visitNode = (node, parentMat) => {
    const world = mulMat4(parentMat, nodeLocalMatrix(node));
    const mesh = node.getMesh();
    if (mesh) visitMesh(mesh, world);
    for (const child of node.listChildren()) visitNode(child, world);
  };

  const scenes = root.listScenes();
  if (scenes.length) {
    for (const scene of scenes) for (const child of scene.listChildren()) visitNode(child, identity);
  } else {
    const children = new Set(nodes.flatMap(n => n.listChildren()));
    for (const node of nodes.filter(n => !children.has(n))) visitNode(node, identity);
  }

  let bounds = null;
  if (Number.isFinite(min[0])) {
    const size = [0, 1, 2].map(i => round3(max[i] - min[i]));
    const center = [0, 1, 2].map(i => round3((min[i] + max[i]) / 2));
    bounds = {
      min: min.map(round3),
      max: max.map(round3),
      size,
      center,
      originOffsetY: round3(min[1]),
      originOffsetXZ: [center[0], center[2]]
    };
  }

  const maxTextureSize = textures.reduce((best, t) => Math.max(best, t.width ?? 0, t.height ?? 0), 0);

  return {
    meshes: meshes.length,
    primitives,
    triangles,
    vertices,
    materials: materials.length,
    textures,
    maxTextureSize,
    skins: skins.length,
    joints: jointSet.size,
    animations,
    nodeCount: nodes.length,
    namedNodes,
    bounds,
    extensionsUsed: root.listExtensionsUsed().map(e => e.extensionName),
    extensionsRequired: root.listExtensionsRequired().map(e => e.extensionName)
  };
}

function mimeForFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.js' || ext === '.mjs') return 'application/javascript; charset=utf-8';
  if (ext === '.glb') return 'model/gltf-binary';
  if (ext === '.gltf') return 'model/gltf+json';
  if (ext === '.bin') return 'application/octet-stream';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

// 断网 Three.js 渲染页 HTML：支持多角度拼图、动作抽帧和透明背景 2D 定妆照
const viewerHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Wishplay Model Inspect</title>
<script type="importmap">
{
  "imports": {
    "three": "/three/three.module.js",
    "three/addons/": "/three/addons/"
  }
}
</script>
</head>
<body style="margin:0;background:#1b2428;">
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const ANGLE_META = {
  front:   { label: '正面 +Z',   yaw: 0,    pitch: 8,  focus: 'full' },
  back:    { label: '背面 -Z',   yaw: 180,  pitch: 8,  focus: 'full' },
  left:    { label: '左侧 -X',   yaw: -90,  pitch: 8,  focus: 'full' },
  right:   { label: '右侧 +X',   yaw: 90,   pitch: 8,  focus: 'full' },
  iso:     { label: '斜俯视',     yaw: 35,   pitch: 36, focus: 'full' },
  closeup: { label: '上半身特写', yaw: 12,   pitch: 5,  focus: 'upper' }
};

function frameCamera(camera, box, { yaw, pitch, focus = 'full', margin = 1.28 }) {
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  let target = center.clone();
  let halfH = Math.max(size.y * 0.5, 0.001);
  let halfW = Math.max(Math.hypot(size.x, size.z) * 0.5, 0.001);

  if (focus === 'upper') {
    target = new THREE.Vector3(center.x, box.min.y + size.y * 0.72, center.z);
    halfH = Math.max(size.y * 0.28, 0.001);
    halfW = Math.max(Math.max(size.x, size.z) * 0.42, 0.001);
  }

  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const distV = (halfH * margin) / Math.tan(vFov / 2);
  const distH = (halfW * margin) / Math.tan(hFov / 2);
  const radius = Math.max(size.x, size.y, size.z) * 0.5;
  const dist = Math.max(distV, distH, radius * 0.6) + radius * 0.35;

  const yRad = THREE.MathUtils.degToRad(yaw);
  const pRad = THREE.MathUtils.degToRad(pitch);
  const cosP = Math.cos(pRad);
  camera.position.set(
    target.x + dist * Math.sin(yRad) * cosP,
    target.y + dist * Math.sin(pRad),
    target.z + dist * Math.cos(yRad) * cosP
  );
  camera.near = Math.max(0.01, dist * 0.02);
  camera.far = Math.max(100, dist * 10);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

window.__RENDER_MODEL__ = async function renderModel(cfg) {
  const errors = [];
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(1);

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xf6f8ff, 0x3b444b, 1.35);
  const key = new THREE.DirectionalLight(0xfff6e5, 2.4);
  key.position.set(4, 7, 6);
  const rim = new THREE.DirectionalLight(0xaad6ff, 1.15);
  rim.position.set(-5, 4, -5);
  const fill = new THREE.DirectionalLight(0xffffff, 0.75);
  fill.position.set(-3, 2, 5);
  scene.add(hemi, key, rim, fill);

  await MeshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(cfg.modelUrl);
  const model = gltf.scene;
  scene.add(model);
  model.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) {
    box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    errors.push('模型没有可见几何体');
  }
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z, 1);

  // 脚底原点参考网格与坐标标尺（仅体检拼图显示，拍定妆照时隐藏）
  const helpers = new THREE.Group();
  const grid = new THREE.GridHelper(Math.ceil(span * 2.4), 10, 0x5c7c88, 0x30424a);
  grid.position.y = 0;
  const originAxes = new THREE.AxesHelper(Math.max(0.25, span * 0.28));
  helpers.add(grid, originAxes);
  scene.add(helpers);

  const cell = cfg.size;
  const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 200);
  const tiles = [];
  let renderedCalls = 0;
  let renderedTriangles = 0;

  renderer.setSize(cell, cell, false);
  renderer.setClearColor(0x1f2b30, 1);

  // 先隐藏辅助参考线测量模型自身的纯 DrawCall 和渲染三角面
  helpers.visible = false;
  frameCamera(camera, box, ANGLE_META.front);
  renderer.info.reset();
  renderer.render(scene, camera);
  renderedCalls = renderer.info.render.calls;
  renderedTriangles = renderer.info.render.triangles;
  helpers.visible = true;

  for (const name of cfg.angles) {
    const spec = ANGLE_META[name] ?? ANGLE_META.front;
    frameCamera(camera, box, spec);
    renderer.render(scene, camera);
    const snap = document.createElement('canvas');
    snap.width = cell;
    snap.height = cell;
    snap.getContext('2d').drawImage(renderer.domElement, 0, 0);
    tiles.push({ label: spec.label, canvas: snap });
  }

  // 动作抽帧
  const animationSamples = [];
  if (cfg.animations !== false && gltf.animations?.length) {
    const mixer = new THREE.AnimationMixer(model);
    const wanted = Array.isArray(cfg.animations) && cfg.animations.length
      ? cfg.animations
      : gltf.animations.slice(0, 3).map((clip, i) => clip.name || ('animation_' + i));
    const fractions = Array.isArray(cfg.animations) && cfg.animations.length ? [0.2, 0.5, 0.8] : [0.5];

    for (const wantedName of wanted) {
      const clip = gltf.animations.find((c, i) => (c.name || ('animation_' + i)) === wantedName);
      if (!clip) continue;
      mixer.stopAllAction();
      const action = mixer.clipAction(clip);
      action.reset().play();
      for (const frac of fractions) {
        const t = Number((clip.duration * frac).toFixed(3));
        mixer.setTime(t);
        model.updateMatrixWorld(true);
        const poseBox = new THREE.Box3().setFromObject(model);
        frameCamera(camera, poseBox.isEmpty() ? box : poseBox, { yaw: 28, pitch: 14, focus: 'full' });
        renderer.render(scene, camera);
        const snap = document.createElement('canvas');
        snap.width = cell;
        snap.height = cell;
        snap.getContext('2d').drawImage(renderer.domElement, 0, 0);
        const label = wantedName + ' @ ' + t + 's';
        tiles.push({ label, canvas: snap });
        animationSamples.push({ name: wantedName, time: t });
      }
    }
    mixer.stopAllAction();
  }

  // 拼接体检 contact sheet
  const cols = Math.min(3, Math.max(1, tiles.length));
  const rows = Math.ceil(tiles.length / cols);
  const pad = 12;
  const headerH = 26;
  const sheet = document.createElement('canvas');
  sheet.width = pad + cols * (cell + pad);
  sheet.height = pad + rows * (cell + headerH + pad);
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#131b1f';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.font = 'bold 13px sans-serif';
  ctx.textBaseline = 'middle';

  tiles.forEach((tile, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cell + pad);
    const y = pad + row * (cell + headerH + pad);
    ctx.fillStyle = '#25333a';
    ctx.fillRect(x, y, cell, headerH);
    ctx.fillStyle = '#eef5f7';
    ctx.fillText(tile.label, x + 8, y + headerH / 2);
    ctx.drawImage(tile.canvas, x, y + headerH);
    ctx.strokeStyle = '#384c56';
    ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell + headerH - 1);
  });

  const sheetPng = sheet.toDataURL('image/png').split(',')[1];

  // 可选：导出透明背景 2D 卡面定妆照
  let cardPng = null;
  if (cfg.card) {
    helpers.visible = false;
    const cw = cfg.card.width;
    const ch = cfg.card.height;
    const cardCam = new THREE.PerspectiveCamera(30, cw / ch, 0.01, 200);
    renderer.setSize(cw, ch, false);
    renderer.setClearColor(0x000000, 0);
    frameCamera(cardCam, box, {
      yaw: cfg.card.yaw,
      pitch: cfg.card.pitch,
      focus: cfg.card.focus,
      margin: cfg.card.focus === 'upper' ? 1.18 : 1.16
    });
    renderer.render(scene, cardCam);
    cardPng = renderer.domElement.toDataURL('image/png').split(',')[1];
  }

  renderer.dispose();
  return { sheetPng, cardPng, animationSamples, renderedCalls, renderedTriangles, errors };
};
</script>
</body>
</html>`;

async function withModelServer(dir, work) {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (urlPath === '/' || urlPath === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(viewerHtml);
      return;
    }
    if (urlPath.startsWith('/three/')) {
      const rel = path.posix.normalize(urlPath.slice('/three/'.length));
      if (!allowedThreeFiles.has(rel)) {
        res.writeHead(404).end('not found');
        return;
      }
      const full = path.join(threeRoot, rel);
      res.writeHead(200, { 'content-type': mimeForFile(full) });
      fs.createReadStream(full).pipe(res);
      return;
    }
    if (urlPath.startsWith('/game/')) {
      const rel = path.posix.normalize(urlPath.slice('/game/'.length));
      try {
        const target = resolveInside(dir, rel, { mustExist: true });
        res.writeHead(200, { 'content-type': mimeForFile(target.full) });
        fs.createReadStream(target.full).pipe(res);
      } catch {
        res.writeHead(404).end('not found');
      }
      return;
    }
    res.writeHead(404).end('not found');
  });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', err => (err ? reject(err) : resolve())));
  const { port } = server.address();
  try {
    return await work(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function normalizeCardOption(dir, card) {
  if (!card) return null;
  const spec = typeof card === 'string' ? { file: card } : card;
  if (!spec || typeof spec.file !== 'string' || !spec.file.trim()) throw Error('card.file 必须是游戏目录里的相对路径');
  if (!spec.file.toLowerCase().endsWith('.png')) throw Error(`卡面定妆照必须以 .png 结尾：${spec.file}`);
  const width = spec.width ?? 512;
  const height = spec.height ?? 640;
  if (!Number.isInteger(width) || width < 64 || width > 2048) throw Error('card.width 必须是 64 到 2048 之间的整数');
  if (!Number.isInteger(height) || height < 64 || height > 2048) throw Error('card.height 必须是 64 到 2048 之间的整数');
  const focus = spec.focus ?? 'full';
  if (focus !== 'full' && focus !== 'upper') throw Error('card.focus 只能写 full 或 upper');
  const dest = resolveInside(dir, spec.file);
  return {
    dest,
    width,
    height,
    yaw: Number.isFinite(spec.yaw) ? spec.yaw : 18,
    pitch: Number.isFinite(spec.pitch) ? spec.pitch : 6,
    focus,
    credit: spec.credit ?? true
  };
}

// 检查 3D 模型结构，并可选在断网浏览器里生成多角度体检拼图与 2D 卡面定妆照
export async function inspectModel({
  dir,
  file,
  out,
  render = true,
  size = 320,
  angles = defaultAngles,
  animations = true,
  card,
  expectedAnimations = [],
  expectedNodes = [],
  maxTriangles,
  maxDrawCalls,
  maxTextureSize
} = {}) {
  if (!Number.isInteger(size) || size < 128 || size > 1024) throw Error('size 必须是 128 到 1024 之间的整数');
  if (!Array.isArray(angles) || !angles.length || angles.some(a => !allowedAngles.has(a))) {
    throw Error(`angles 只能包含：${defaultAngles.join('、')}`);
  }
  const source = resolveInside(dir, file, { mustExist: true });
  const ext = assertModelExt(source.rel);
  const cardSpec = normalizeCardOption(dir, card);

  const { json, bytes } = readRawGltfJson(source.full, ext);
  const { externalUris, unsafeUris } = inspectExternalUris(json, dir, source.rel);
  if (unsafeUris.length) {
    throw Error(`模型包含不可用或越界的外部引用：\n- ${unsafeUris.join('\n- ')}`);
  }

  const io = await createIO();
  const doc = await io.read(source.full);
  const stats = analyzeDocument(doc);

  const issues = [];
  const hints = [];

  if (stats.triangles === 0) issues.push('模型没有三角面（triangles = 0）');
  if (externalUris.length) hints.push(`模型引用了 ${externalUris.length} 个外部文件，打包成单文件 .glb 更利于离线分发`);

  const animNames = new Set(stats.animations.map(a => a.name));
  for (const name of expectedAnimations) {
    if (!animNames.has(name)) issues.push(`缺少预期动作：${name}`);
  }

  const nodeNames = new Set(stats.namedNodes);
  for (const name of expectedNodes) {
    if (!nodeNames.has(name)) issues.push(`缺少关键节点：${name}`);
  }

  if (Number.isInteger(maxTriangles) && stats.triangles > maxTriangles) {
    issues.push(`三角面数超标：当前 ${stats.triangles}，上限 ${maxTriangles}`);
  }
  if (Number.isInteger(maxDrawCalls) && stats.primitives > maxDrawCalls) {
    issues.push(`网格图元数超标：当前 ${stats.primitives}，上限 ${maxDrawCalls}`);
  }
  if (Number.isInteger(maxTextureSize) && stats.maxTextureSize > maxTextureSize) {
    issues.push(`贴图尺寸超标：当前最大 ${stats.maxTextureSize}px，上限 ${maxTextureSize}px`);
  }

  if (stats.bounds) {
    const [, h] = stats.bounds.size;
    const horiz = Math.max(stats.bounds.size[0], stats.bounds.size[2], 0.001);
    if (h > 0 && Math.abs(stats.bounds.originOffsetY) > Math.max(0.02, h * 0.05)) {
      hints.push(`脚底未对齐 y=0（当前最低点 y=${stats.bounds.originOffsetY}），放进场景可能悬空或陷地`);
    }
    if (Math.hypot(...stats.bounds.originOffsetXZ) > Math.max(0.05, horiz * 0.15)) {
      hints.push(`水平中心偏离原点（中心 x=${stats.bounds.originOffsetXZ[0]}, z=${stats.bounds.originOffsetXZ[1]}）`);
    }
  }
  if (stats.primitives > 50 && stats.skins === 0) {
    hints.push(`当前包含 ${stats.primitives} 个绘制图元，建议用 model_optimize 合并网格以降低 DrawCall`);
  }
  if (bytes > 2_000_000 && !stats.extensionsUsed.includes('EXT_meshopt_compression')) {
    hints.push(`模型体积 ${(bytes / 1e6).toFixed(2)} MB 且未启用压缩，建议用 model_optimize 压缩并生成 LOD`);
  }

  let renderResult = null;
  let cardResult = null;

  if (render || cardSpec) {
    const output = await withModelServer(dir, async origin => {
      const { browser, page } = await openBrowser(async b => ({ browser: b, page: await b.newPage() }));
      const pageErrors = [];
      page.on('pageerror', err => pageErrors.push(err.message));
      try {
        await page.goto(origin, { waitUntil: 'load', timeout: 20_000 });
        await page.waitForFunction(() => typeof window.__RENDER_MODEL__ === 'function', { timeout: 15_000 }).catch(() => {
          throw Error(pageErrors.length ? `渲染页脚本初始化失败：${pageErrors.join('；')}` : '渲染页未在 15 秒内就绪');
        });
        const rendered = await atMost(45_000, page.evaluate(cfg => window.__RENDER_MODEL__(cfg), {
          modelUrl: `${origin}/game/${source.rel}`,
          size,
          angles,
          animations,
          card: cardSpec ? {
            width: cardSpec.width,
            height: cardSpec.height,
            yaw: cardSpec.yaw,
            pitch: cardSpec.pitch,
            focus: cardSpec.focus
          } : null
        }));
        if (!rendered) throw Error('模型渲染超时（超过 45 秒）');
        rendered.errors.push(...pageErrors);
        return rendered;
      } finally {
        await browser.close().catch(() => {});
      }
    });

    if (output.errors.length) issues.push(...output.errors.map(e => `渲染报错：${e}`));

    if (render) {
      const sheetPath = out
        ? path.resolve(out)
        : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-model-')), `${path.basename(source.rel, ext)}-sheet.png`);
      fs.mkdirSync(path.dirname(sheetPath), { recursive: true });
      fs.writeFileSync(sheetPath, Buffer.from(output.sheetPng, 'base64'));
      renderResult = {
        sheet: sheetPath,
        angles,
        animationSamples: output.animationSamples,
        renderedCalls: output.renderedCalls,
        renderedTriangles: output.renderedTriangles,
        errors: output.errors
      };
    }

    if (cardSpec && output.cardPng) {
      fs.mkdirSync(path.dirname(cardSpec.dest.full), { recursive: true });
      const pngBuf = Buffer.from(output.cardPng, 'base64');
      fs.writeFileSync(cardSpec.dest.full, pngBuf);
      const creditUpdated = cardSpec.credit === false ? false : upsertCredit(dir, cardSpec.dest.rel, {
        name: typeof cardSpec.credit === 'string' && cardSpec.credit.trim()
          ? cardSpec.credit.trim()
          : `${path.basename(source.rel, ext)} 2D 卡面立绘`,
        author: assetAuthor(dir),
        license: 'CC0-1.0',
        source: `由 Wishplay model_inspect 从 ${source.rel} 离线渲染生成`
      });
      cardResult = {
        file: cardSpec.dest.full,
        rel: cardSpec.dest.rel,
        width: cardSpec.width,
        height: cardSpec.height,
        bytes: pngBuf.length,
        creditUpdated
      };
    }
  }

  return {
    dir: source.root,
    file: source.full,
    rel: source.rel,
    ok: issues.length === 0,
    bytes,
    ...stats,
    externalUris,
    ...(renderResult && { render: renderResult }),
    ...(cardResult && { card: cardResult }),
    issues,
    hints
  };
}

export function describeModelInspect(res) {
  const lines = [
    `${res.ok ? '✓' : '✗'} 模型体检：${res.rel}（${(res.bytes / 1024).toFixed(1)} KB）`,
    `  几何：${res.triangles} 三角面，${res.vertices} 顶点，${res.meshes} 网格 / ${res.primitives} 绘制图元`,
    `  材质与贴图：${res.materials} 材质，${res.textures.length} 贴图${res.maxTextureSize ? `（最大 ${res.maxTextureSize}px）` : ''}`,
    `  骨骼与动作：${res.skins} 蒙皮（${res.joints} 骨骼），${res.animations.length} 个动作${res.animations.length ? `：${res.animations.map(a => `${a.name}(${a.duration}s)`).join('、')}` : ''}`
  ];
  if (res.bounds) {
    lines.push(`  尺寸与原点：宽×高×深 ${res.bounds.size.join(' × ')}，脚底 y=${res.bounds.originOffsetY}，中心 xz=(${res.bounds.originOffsetXZ.join(', ')})`);
  }
  if (res.namedNodes.length) {
    const shown = res.namedNodes.slice(0, 12).join('、');
    lines.push(`  具名节点（${res.namedNodes.length} 个）：${shown}${res.namedNodes.length > 12 ? '…' : ''}`);
  }
  if (res.extensionsUsed.length) lines.push(`  扩展：${res.extensionsUsed.join('、')}`);
  if (res.render) {
    lines.push(`  离线渲染：DrawCall ${res.render.renderedCalls}，渲染三角面 ${res.render.renderedTriangles}，拼图在 ${res.render.sheet}`);
  }
  if (res.card) {
    lines.push(`  2D 卡面定妆照：${res.card.rel}（${res.card.width}×${res.card.height}，${res.card.bytes} 字节）${res.card.creditUpdated ? '，已登记到 credits.json' : ''}`);
  }
  for (const issue of res.issues) lines.push(`  ✗ 问题：${issue}`);
  for (const hint of res.hints) lines.push(`  ! 建议：${hint}`);
  return lines.join('\n');
}

// 跨平台无原生依赖贴图缩放（使用断网浏览器 Canvas，避免引入平台相关原生二进制）
async function resizeTexturesInDoc(doc, maxTextureSize) {
  const oversized = doc.getRoot().listTextures().filter(tex => {
    const size = tex.getSize();
    const mime = tex.getMimeType();
    return size && (size[0] > maxTextureSize || size[1] > maxTextureSize) && /^image\/(png|jpeg|webp)$/.test(mime);
  });
  if (!oversized.length) return 0;

  const jobs = oversized.map((tex, index) => {
    const [w, h] = tex.getSize();
    const ratio = maxTextureSize / Math.max(w, h);
    return {
      index,
      mime: tex.getMimeType(),
      width: Math.max(1, Math.round(w * ratio)),
      height: Math.max(1, Math.round(h * ratio)),
      dataUrl: `data:${tex.getMimeType()};base64,${Buffer.from(tex.getImage()).toString('base64')}`
    };
  });

  const { browser, page } = await openBrowser(async b => ({ browser: b, page: await b.newPage() }));
  let resized;
  try {
    resized = await page.evaluate(async list => {
      const results = [];
      for (const item of list) {
        const img = new Image();
        img.src = item.dataUrl;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = item.width;
        canvas.height = item.height;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, item.width, item.height);
        const outMime = item.mime === 'image/png' ? 'image/png' : 'image/webp';
        const data = canvas.toDataURL(outMime, 0.88).split(',')[1];
        results.push({ index: item.index, mime: outMime, data });
      }
      return results;
    }, jobs);
  } finally {
    await browser.close().catch(() => {});
  }

  for (const item of resized) {
    const tex = oversized[item.index];
    tex.setImage(new Uint8Array(Buffer.from(item.data, 'base64')));
    tex.setMimeType(item.mime);
  }
  return resized.length;
}

// 3D 模型无头优化：去重清理、静态网格合并、贴图缩放、减面、Meshopt 压缩与多档 LOD 一键产出
export async function optimizeModel({
  dir,
  file,
  out,
  merge = true,
  keepNamed = false,
  simplify: simplifyRatio,
  error = 0.01,
  maxTextureSize,
  compress = true,
  lods = [],
  credit = true
} = {}) {
  if (simplifyRatio !== undefined && (typeof simplifyRatio !== 'number' || simplifyRatio < 0.05 || simplifyRatio > 1)) {
    throw Error('simplify 必须是 0.05 到 1 之间的小数');
  }
  if (typeof error !== 'number' || error <= 0 || error > 0.5) {
    throw Error('error 必须是 0 到 0.5 之间的小数');
  }
  if (maxTextureSize !== undefined && (!Number.isInteger(maxTextureSize) || maxTextureSize < 64 || maxTextureSize > 4096)) {
    throw Error('maxTextureSize 必须是 64 到 4096 之间的整数');
  }
  if (!Array.isArray(lods) || lods.some(r => typeof r !== 'number' || r < 0.05 || r >= 1)) {
    throw Error('lods 必须是 0.05 到 1（不含 1）之间的小数数组，例如 [0.45, 0.18]');
  }

  const source = resolveInside(dir, file, { mustExist: true });
  const ext = assertModelExt(source.rel);
  const { json, bytes: sourceBytes } = readRawGltfJson(source.full, ext);
  const { unsafeUris } = inspectExternalUris(json, dir, source.rel);
  if (unsafeUris.length) throw Error(`模型包含不可用或越界的外部引用：\n- ${unsafeUris.join('\n- ')}`);

  const defaultOutRel = `${source.rel.slice(0, -ext.length)}.opt.glb`;
  const targetRel = out ?? defaultOutRel;
  if (!targetRel.toLowerCase().endsWith('.glb')) throw Error(`优化输出必须以 .glb 结尾：${targetRel}`);
  const target = resolveInside(dir, targetRel);

  const io = await createIO();
  const doc = await io.read(source.full);
  doc.setLogger(silentLogger);
  const before = analyzeDocument(doc);
  const notes = [];

  if (maxTextureSize) {
    const count = await resizeTexturesInDoc(doc, maxTextureSize);
    if (count) notes.push(`已将 ${count} 张超尺寸贴图缩放到不超过 ${maxTextureSize}px`);
  }

  const hasRigOrAnim = before.skins > 0 || before.animations.length > 0;
  await doc.transform(dedup(), prune());

  if (merge) {
    if (hasRigOrAnim) {
      await doc.transform(join({ keepNamed: true }));
      notes.push('模型含骨骼或动作，已保留节点层级并仅做安全合并');
    } else {
      await doc.transform(flatten(), join({ keepNamed }));
    }
  }

  // 在压缩前存一份基线二进制，供多档 LOD 从同一份干净几何衍生
  const baseBinary = lods.length ? await io.writeBinary(doc) : null;

  if (simplifyRatio !== undefined && simplifyRatio < 1) {
    await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: simplifyRatio, error }));
  }
  if (compress) {
    await doc.transform(quantize(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    notes.push('已启用 EXT_meshopt_compression，加载时请调用 loader.setMeshoptDecoder(MeshoptDecoder)');
  }

  fs.mkdirSync(path.dirname(target.full), { recursive: true });
  const outBinary = await io.writeBinary(doc);
  fs.writeFileSync(target.full, outBinary);
  const after = analyzeDocument(doc);

  const updateCredit = (rel, suffix) => (credit === false ? false : upsertCredit(dir, rel, {
    name: typeof credit === 'string' && credit.trim()
      ? `${credit.trim()}${suffix}`
      : `${path.basename(source.rel, ext)} 3D 模型${suffix}`,
    author: assetAuthor(dir),
    license: 'CC0-1.0',
    source: `由 Wishplay model_optimize 从 ${source.rel} 优化生成`
  }));

  const mainCredit = updateCredit(target.rel, '（优化版）');

  const lodResults = [];
  const baseNoExt = target.rel.slice(0, -4);
  for (let i = 0; i < lods.length; i += 1) {
    const ratio = lods[i];
    const level = i + 1;
    const lodDest = resolveInside(dir, `${baseNoExt}.lod${level}.glb`);
    const lodDoc = await io.readBinary(baseBinary);
    lodDoc.setLogger(silentLogger);
    await lodDoc.transform(
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio, error: Math.min(0.5, error * (level + 1)) }),
      prune()
    );
    if (compress) {
      await lodDoc.transform(quantize(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    }
    fs.mkdirSync(path.dirname(lodDest.full), { recursive: true });
    const lodBin = await io.writeBinary(lodDoc);
    fs.writeFileSync(lodDest.full, lodBin);
    const lodStats = analyzeDocument(lodDoc);
    const lodCredit = updateCredit(lodDest.rel, `（LOD${level}）`);
    lodResults.push({
      level,
      ratio,
      file: lodDest.full,
      rel: lodDest.rel,
      bytes: lodBin.byteLength,
      triangles: lodStats.triangles,
      primitives: lodStats.primitives,
      creditUpdated: lodCredit
    });
  }

  const savedPercent = sourceBytes > 0 ? Number((((sourceBytes - outBinary.byteLength) / sourceBytes) * 100).toFixed(1)) : 0;

  return {
    dir: source.root,
    source: {
      rel: source.rel,
      bytes: sourceBytes,
      triangles: before.triangles,
      primitives: before.primitives,
      materials: before.materials,
      textures: before.textures.length
    },
    output: {
      file: target.full,
      rel: target.rel,
      bytes: outBinary.byteLength,
      triangles: after.triangles,
      primitives: after.primitives,
      materials: after.materials,
      textures: after.textures.length,
      savedPercent,
      meshopt: Boolean(compress),
      creditUpdated: mainCredit
    },
    lods: lodResults,
    notes
  };
}

export function describeModelOptimize(res) {
  const { source, output, lods, notes } = res;
  const lines = [
    `✓ 已优化模型：${source.rel} → ${output.rel}`,
    `  体积：${(source.bytes / 1024).toFixed(1)} KB → ${(output.bytes / 1024).toFixed(1)} KB（变化 ${output.savedPercent >= 0 ? `减少 ${output.savedPercent}%` : `增加 ${Math.abs(output.savedPercent)}%`}）`,
    `  几何：${source.triangles} → ${output.triangles} 三角面，${source.primitives} → ${output.primitives} 绘制图元，${source.materials} → ${output.materials} 材质`
  ];
  if (output.creditUpdated) lines.push('  已同步登记到 credits.json');
  for (const lod of lods) {
    lines.push(`  LOD${lod.level}（目标 ${Math.round(lod.ratio * 100)}%）：${lod.rel}（${(lod.bytes / 1024).toFixed(1)} KB，${lod.triangles} 面，${lod.primitives} 图元）`);
  }
  for (const note of notes) lines.push(`  说明：${note}`);
  return lines.join('\n');
}
