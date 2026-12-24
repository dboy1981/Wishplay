// 画面：模型、灯光、云海、镜头和小动画。发生了什么由 run.js 决定，这里只管画出来。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { decor, flag, platforms } from './level.js';
import { isOver } from './player.js';
import { rules } from './run.js';

const { damp, randFloat, randFloatSpread } = THREE.MathUtils;
const colors = { cloud: 0xf0f5ff, fog: 0xd6ebf7, above: 0xffffff, below: 0x8fa6e0, sun: 0xffe9c4, confetti: [0xffcf4a, 0xff7b6b, 0x5fd3a6, 0x6aa9ff] };

export class View {
  constructor(stage) {
    this.stage = stage;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // 背景透明，天空的颜色写在 theme.css 里
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); // 再高看不出差别，只会更费电
    this.renderer.shadowMap.enabled = true;
    stage.append(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(colors.fog, 20, 58);
    this.scene.add(new THREE.HemisphereLight(colors.above, colors.below, 2.2));
    this.sun = new THREE.DirectionalLight(colors.sun, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow, { bias: -0.0004, normalBias: 0.04 }); // 不然平面上会有一圈圈条纹
    Object.assign(this.sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, far: 40 }); // 只算人周围这一片的影子
    this.scene.add(this.sun, this.sun.target);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 90);
    this.focus = new THREE.Vector3(); // 镜头看着哪里
    this.floor = 0; // 最近一次站着的高度
    this.near = 0.6; // 玩的时候是 1，开始和到终点的时候拉近
    this.now = 0; // 画了多少秒
    this.drawnAt = 0; // 上一帧是什么时候画的
    this.waits = []; // 最近每一帧等了多少秒
    // 太慢的时候，照这个顺序一样一样省，够快了就停
    this.savings = [
      () => { this.clouds.visible = false; },
      () => { this.sun.castShadow = false; }
    ];
    if (this.renderer.getPixelRatio() > 1) this.savings.unshift(() => this.renderer.setPixelRatio(1));
    new ResizeObserver(() => this.fit()).observe(stage);
    this.fit();
  }

  async load() {
    const loader = new GLTFLoader().setPath('assets/models/');
    const names = new Set(['character', 'coin', 'flag', ...[...platforms, ...decor].map(({ model }) => model)]);
    this.models = {};
    await Promise.all([...names].map(async name => { this.models[name] = await loader.loadAsync(`${name}.glb`); }));
    this.models.coin.scene.traverse(part => { this.paint ??= part.material; });

    this.hero = this.add('character');
    this.mixer = new THREE.AnimationMixer(this.hero);
    this.moves = Object.fromEntries(this.models.character.animations.map(clip => [clip.name, this.mixer.clipAction(clip)]));
    this.platforms = platforms.map(({ model }) => this.add(model));
    this.flag = this.add('flag', flag);
    this.flag.scale.setScalar(1.7);
    for (const { model, at } of decor) this.add(model, at).rotation.y = at[0] * 5;
    this.addClouds();

    // 跳起来的时候，正下方有个白圈，看它就知道会落在哪
    this.spot = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.3, 24), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false }));
    this.spot.rotation.x = -Math.PI / 2;

    this.confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.16, 0.1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 90);
    this.confetti.frustumCulled = false;
    for (let i = 0; i < this.confetti.count; i += 1) this.confetti.setColorAt(i, new THREE.Color(colors.confetti[i % 4]));
    this.scene.add(this.spot, this.confetti);
  }

  add(name, [x, y, z] = [0, 0, 0]) {
    const object = this.models[name].scene.clone();
    object.traverse(part => {
      if (!part.isMesh) return;
      if (part.material.name === this.paint.name) part.material = this.paint; // 这些模型用的是同一张颜色图，只留一份
      part.castShadow = part.receiveShadow = true;
    });
    object.position.set(x, y, z);
    this.scene.add(object);
    return object;
  }

  // 云是一串叠在一起的白球。下面铺成云海，两边的远处再飘几朵
  addClouds() {
    const balls = [];
    for (let i = 0; i < 80; i += 1) {
      const high = i % 8 === 0;
      const size = high ? randFloat(0.8, 1.6) : randFloat(2, 4);
      const x = high ? (i % 16 ? 1 : -1) * randFloat(14, 26) : randFloatSpread(76);
      const y = high ? randFloat(1, 9) : randFloat(-10, -7);
      const z = high ? randFloat(-55, -8) : randFloat(-66, 12);
      for (const side of [-2, -1, 0, 1, 2]) {
        const ball = new THREE.Object3D();
        ball.position.set(x + side * size * 0.9, y + randFloatSpread(0.4) * size, z + randFloatSpread(0.8) * size);
        ball.scale.setScalar(size * (1.25 - Math.abs(side) * 0.3));
        ball.updateMatrix();
        balls.push(ball.matrix);
      }
    }
    this.clouds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), new THREE.MeshLambertMaterial({ color: colors.cloud }), balls.length);
    balls.forEach((matrix, i) => this.clouds.setMatrixAt(i, matrix));
    this.clouds.frustumCulled = false;
    this.scene.add(this.clouds);
  }

  // 画布跟着屏幕大小变。竖着拿手机时画面窄，镜头要离远一点、看得更开
  fit() {
    const { clientWidth: width, clientHeight: height } = this.stage;
    const tall = width < height;
    this.offset = tall ? new THREE.Vector3(0, 8.4, 10.4) : new THREE.Vector3(0, 5.6, 8.4);
    this.camera.fov = tall ? 62 : 48;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  // 每一帧都照着 run 重新摆一遍。seconds 是离上一帧过了几秒
  draw(run, seconds) {
    this.now += seconds;
    this.drawPlatforms(run);
    this.drawCoins(run);
    this.drawHero(run, seconds);
    this.drawConfetti(run);
    this.moveCamera(run, seconds);
    this.flag.rotation.y = -1.4 + Math.sin(this.now * 2.2) * 0.25;
    this.clouds.position.x = Math.sin(this.now * 0.06) * 4;
    this.renderer.render(this.scene, this.camera);

    this.saveIfSlow();
  }

  // 每两秒看一次，太慢就省一样。看中间那一帧，偶尔卡一下不算。手机省电时本来就只有 30 帧，也不算慢
  saveIfSlow() {
    const now = performance.now() / 1000;
    this.waits.push(Math.min(0.5, now - this.drawnAt));
    this.drawnAt = now;
    if (this.waits.reduce((sum, wait) => sum + wait) < 2) return;
    const middle = this.waits.sort((a, b) => a - b)[this.waits.length >> 1];
    if (middle > 1 / 26) this.savings.shift()?.();
    this.waits = [];
  }

  drawPlatforms(run) {
    run.solids.forEach(({ x, y, z, h, steppedAt }, i) => {
      const shaking = steppedAt !== null && run.time - steppedAt < rules.shake;
      this.platforms[i].position.set(x + (shaking ? Math.sin(run.time * 70) * 0.04 : 0), y - h, z);
    });
  }

  drawCoins(run) {
    this.coins ??= run.coins.map(() => this.add('coin'));
    run.coins.forEach(({ x, y, z, takenAt }, i) => {
      const flying = takenAt === null ? 0 : (run.time - takenAt) / 0.4; // 捡到以后转着飞上去，0.4 秒后不见
      const coin = this.coins[i];
      coin.visible = flying < 1;
      coin.position.set(x, y + Math.sin(this.now * 2.5 + i) * 0.06 + flying * 1.2, z);
      coin.rotation.y = this.now * 2.5 + i + flying * 9;
      coin.scale.setScalar(1.25 * (1 - flying ** 3));
    });
  }

  drawHero({ player, solids, wonAt }, seconds) {
    const { hero, spot } = this;
    const speed = Math.hypot(player.vx, player.vz);
    hero.position.set(player.x, player.y, player.z);
    if (speed > 0.3 || wonAt) {
      const turn = (wonAt ? 0 : Math.atan2(player.vx, player.vz)) - hero.rotation.y; // 朝着走的方向，到了终点就转过来看镜头
      hero.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-seconds * 14)); // 从近的那边转过去
    }
    hero.scale.set(damp(hero.scale.x, 1, 9, seconds), damp(hero.scale.y, 1, 9, seconds), damp(hero.scale.z, 1, 9, seconds));
    this.act(!player.ground ? 'jump' : speed > 0.4 ? 'walk' : 'idle');
    this.mixer.update(seconds);

    const under = solids.filter(solid => solid.y <= player.y && isOver(solid, player)).sort((a, b) => b.y - a.y)[0];
    spot.visible = Boolean(under) && !player.ground;
    if (spot.visible) spot.position.set(player.x, under.y + 0.07, player.z);
  }

  // 换动作，和前一个动作接起来
  act(name) {
    if (this.acting === name) return;
    this.moves[this.acting]?.fadeOut(0.12);
    this.moves[name].reset().fadeIn(0.12).play();
    this.acting = name;
  }

  // 起跳时拉长，落地时压扁
  squash(x, y) {
    this.hero.scale.set(x, y, x);
  }

  // 到终点时撒彩纸
  drawConfetti({ wonAt, time }) {
    const { confetti } = this;
    const since = time - wonAt;
    confetti.visible = wonAt > 0 && since < 4;
    if (!confetti.visible) return;
    const piece = new THREE.Object3D();
    for (let i = 0; i < confetti.count; i += 1) {
      const [angle, push] = [i * 2.4, 1 + (i * 7 % 10) / 4];
      const fall = Math.max(0, since - 0.45);
      piece.position.set(
        flag[0] + Math.cos(angle) * push * Math.min(1, since * 1.6) + Math.sin(since * 3 + i) * 0.15,
        flag[1] + 1.2 + push * Math.sin(Math.min(since * 2.2, Math.PI / 2)) - fall * (0.9 + (i % 5) / 6),
        flag[2] + Math.sin(angle) * push * Math.min(1, since * 1.6)
      );
      piece.rotation.set(since * (3 + i % 4), angle, since * (2 + i % 3));
      piece.updateMatrix();
      confetti.setMatrixAt(i, piece.matrix);
    }
    confetti.instanceMatrix.needsUpdate = true;
  }

  moveCamera({ player, time, wonAt }, seconds) {
    const { focus, camera, sun } = this;
    if (player.ground || player.y < this.floor) this.floor = player.y; // 跳起来时镜头不跟着上下晃
    if (focus.distanceTo(player) > 20) focus.copy(player); // 重新开始时离得远，直接切过去
    focus.x = damp(focus.x, player.x + player.vx * 0.35, 5, seconds); // 往前看一点
    focus.y = damp(focus.y, this.floor, 4, seconds);
    focus.z = damp(focus.z, player.z + player.vz * 0.35, 5, seconds);
    this.near = damp(this.near, time && !wonAt ? 1 : 0.6, 3, seconds);
    camera.position.copy(this.offset).multiplyScalar(this.near).add(focus);
    camera.lookAt(focus.x, focus.y + 0.6, focus.z);
    sun.target.position.copy(focus);
    sun.position.set(focus.x - 6, focus.y + 16, focus.z + 6);
  }
}
