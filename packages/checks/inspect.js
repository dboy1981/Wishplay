// 从浏览器里看游戏页面：画面在哪、用了什么引擎、支持哪些操作、有没有声音和存档。都是实测，不猜代码。

// 怎么认出引擎：页面里的版本号，或者启动时打印的那行字。名字用 npm 包名，和 game.json 的 engine 一致
const engines = [
  { name: 'phaser', version: 'Phaser.VERSION', banner: /\bPhaser (?:CE )?v(\d[\w.-]*)/ },
  { name: 'three', version: '__THREE__', prefix: 'r' },
  { name: 'babylonjs', version: 'BABYLON.Engine.Version', banner: /\bBabylon\.js v(\d[\w.-]*)/ },
  { name: 'playcanvas', version: 'pc.version' },
  { name: 'pixi.js', version: 'PIXI.VERSION', banner: /\bPixi(?:JS|\.js) (\d[\w.-]*)/ },
  { name: 'p5', version: 'p5.VERSION' },
  { name: 'excalibur', version: 'ex.EX_VERSION', banner: /\bExcalibur\.js \(v(\d[\w.-]*)/ },
  { name: 'littlejsengine', banner: /\bLittleJS Engine v(\d[\w.-]*)/ },
  { name: 'godot', banner: /\bGodot Engine v(\d+(?:\.\d+)+)/ }
];

// 监听了哪些事件，就算支持哪种操作。用手指点也会产生 click 和 pointer 事件
const inputs = {
  keyboard: /^key/,
  mouse: /^(mouse|pointer|click|dblclick|wheel|contextmenu)/,
  touch: /^(touch|pointer|click)/,
  gamepad: /^gamepad/
};

// 游戏自己合成声音时会用到的节点。直接播放录音的 AudioBufferSource 由 takeNotes 判断
const synthesizers = /^(Oscillator|MediaElementAudioSource|AudioWorklet|ScriptProcessor)/;

// 在游戏之前运行。读过存档、放过声音、画布上写过什么字，事后从页面上看不出来，所以先记下
function takeNotes(key) {
  const notes = { drawn: [] };
  try {
    notes.drawn = parent[key].drawn; // 同一个网站的内嵌页面，把字记到外层一起读
  } catch {}
  Object.defineProperty(window, key, { value: notes });
  const { getItem } = Storage.prototype;
  Storage.prototype.getItem = function (name) {
    if (this === window.localStorage) notes.saves = true;
    return getItem.call(this, name);
  };
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (...when) {
    if (this.buffer?.length > 1) notes.audio = true; // 引擎会放一段只有一个采样点的空声音来解锁，不算
    return start.apply(this, when);
  };
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (kind) {
    const pen = getContext.apply(this, arguments);
    if (pen && /webgl|webgpu/.test(kind)) window[`${key}.3d`]?.('');
    if (!pen && kind === 'webgpu') window[`${key}.webgpu`]?.('');
    return pen;
  };
  if (navigator.gpu?.requestAdapter) {
    const { requestAdapter } = navigator.gpu;
    navigator.gpu.requestAdapter = function () {
      return Promise.resolve(requestAdapter.apply(this, arguments)).then(adapter => {
        if (!adapter) window[`${key}.webgpu`]?.('');
        return adapter;
      });
    };
  }
  const seen = new Set();
  for (const name of ['fillText', 'strokeText']) {
    const draw = CanvasRenderingContext2D.prototype[name];
    CanvasRenderingContext2D.prototype[name] = function (text) {
      // 分数这类字一直在变，记够就停
      if (seen.size < 2_000 && !seen.has(text)) {
        seen.add(text);
        notes.drawn.push(`${text}`);
      }
      return draw.apply(this, arguments);
    };
  }
}

const hasSaves = async () => Boolean(localStorage.length || (await indexedDB.databases()).length);

// 一块画布只能有一种画法，要别的种类会得到 null。画布交给后台线程以后看不出来，按 canvas 算
function renderOf(index) {
  const canvas = document.querySelectorAll('canvas')[index];
  if (!canvas) return 'dom';
  try {
    if (canvas.getContext('2d')) return 'canvas';
    if (canvas.getContext('webgl2') || canvas.getContext('webgl')) return 'webgl';
    if (canvas.getContext('webgpu')) return 'webgpu';
  } catch {}
  return 'canvas';
}

// 一份快照里每个页面写了哪些字，加上输入框里的内容
function wordsIn({ documents, strings }) {
  return documents.map(({ nodes }) => {
    const nameOf = index => strings[nodes.nodeName[index]];
    const words = nodes.nodeValue.map((value, index) =>
      nameOf(index) === '#text' && !/^(script|style|noscript)$/i.test(nameOf(nodes.parentIndex[index])) ? strings[value] : '');
    for (const { index, value } of [nodes.inputValue, nodes.textValue]) index.forEach((at, i) => { words[at] = strings[value[i]]; });
    return words.join(' ');
  });
}

// 要在打开游戏之前调用
export async function inspectPage(context, page) {
  const notesKey = 'wishplay.notes';
  const printed = [];
  const popups = [];
  let synthesized = false;
  page.on('console', message => { if (printed.length < 100) printed.push(message.text().slice(0, 300).replaceAll('%c', ' ')); });
  await context.addInitScript(takeNotes, notesKey);
  const devtools = await context.newCDPSession(page);
  devtools.on('WebAudio.audioNodeCreated', ({ node }) => { synthesized ||= synthesizers.test(node.nodeType); });
  devtools.on('Media.playersCreated', () => { synthesized = true; });
  devtools.on('Page.javascriptDialogOpening', ({ message }) => { if (popups.length < 100) popups.push(message); });
  // 游戏一用 3D 就通知过来。3D 画面准备好以前页面可能一直没有反应，到时候再问就晚了
  let has3d = false;
  let missedWebGpu = false;
  devtools.on('Runtime.bindingCalled', ({ name }) => {
    has3d ||= name === `${notesKey}.3d`;
    missedWebGpu ||= name === `${notesKey}.webgpu`;
  });
  await Promise.all(['WebAudio', 'Media', 'Page', 'Runtime'].map(domain => devtools.send(`${domain}.enable`)));
  await Promise.all(['3d', 'webgpu'].map(suffix => devtools.send('Runtime.addBinding', { name: `${notesKey}.${suffix}` })));

  async function ask(method, options) {
    const { result, exceptionDetails: failure } = await devtools.send(`Runtime.${method}`, { awaitPromise: true, ...options });
    if (failure) throw Error(failure.exception?.description ?? failure.text);
    return result;
  }

  // 在游戏自己的环境里算一个表达式，能看到游戏的变量
  const evaluate = async (expression, contextId) => (await ask('evaluate', { expression, contextId, returnByValue: true })).value;

  // 运行一段代码，和在浏览器的控制台里一样：能写 await，同一个名字能再声明一次，带回最后一行的值
  async function run(code) {
    const { objectId, value } = await ask('evaluate', { expression: code, replMode: true });
    if (!objectId) return value;
    async function settle() {
      const result = await this;
      try {
        JSON.stringify(result);
        return result;
      } catch {
        return `${result}`; // 引擎的对象互相指来指去，只说是哪一种
      }
    }
    return (await ask('callFunctionOn', { objectId, functionDeclaration: `${settle}`, returnByValue: true })).value;
  }

  // 游戏常把自己的地图类取名叫 Map，盖掉浏览器自带的，Playwright 的 evaluate 就会失灵。
  // 所以在单独的环境里看页面：页面是同一个，但不受游戏改过的名字影响
  async function look(script, ...args) {
    const { frameTree } = await devtools.send('Page.getFrameTree');
    const { executionContextId } = await devtools.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'wishplay' });
    return evaluate(`(${script})(...${JSON.stringify(args)})`, executionContextId);
  }

  async function findEngine() {
    for (const { name, version: path, banner, prefix = '' } of engines) {
      const version = (path && await evaluate(`try { ${path} } catch {}`)) ?? (banner && printed.map(line => line.match(banner)?.[1]).find(Boolean));
      if (/^\d[\w.-]{0,40}$/.test(version)) return { name, version: prefix + version };
    }
    return null;
  }

  async function findInputs() {
    const groups = await Promise.all(['window', 'document'].map(async expression => {
      const { result } = await devtools.send('Runtime.evaluate', { expression });
      const { listeners } = await devtools.send('DOMDebugger.getEventListeners', { objectId: result.objectId, depth: -1, pierce: true });
      return listeners.map(({ type }) => type);
    }));
    const heard = groups.flat();
    return Object.keys(inputs).filter(name => heard.some(type => inputs[name].test(type)));
  }

  // 玩过以后调用。canvas 是游戏画面在页面里排第几的画布，没有画布时是 -1
  async function measure(canvas) {
    // 软件渲染一帧可能要几秒；独立的读取一起发给浏览器，仍要等每一项都返回。
    const [notes, engine, render, input] = await Promise.all([
      evaluate(`window[${JSON.stringify(notesKey)}]`), findEngine(), look(renderOf, canvas), findInputs()
    ]);
    return {
      engine, render, input,
      audio: Boolean(notes.audio || synthesized),
      saves: Boolean(notes.saves || await look(hasSaves))
    };
  }

  // 玩家能看到的字：写在页面上的（影子 DOM、内嵌页面和还没显示出来的都算）、画在画布上的，还有弹窗里的
  async function read() {
    const words = async session => {
      const [{ result }, snapshot] = await Promise.all([
        session.send('Runtime.evaluate', { expression: `window[${JSON.stringify(notesKey)}]?.drawn`, returnByValue: true }),
        session.send('DOMSnapshot.captureSnapshot', { computedStyles: [] })
      ]);
      return [...wordsIn(snapshot), (result.value ?? []).join(' ')];
    };
    // 只有单独进程的内嵌页面能接通，其他的在主页面里一起读到了
    const inner = page.frames().filter(frame => frame !== page.mainFrame()).map(frame => context.newCDPSession(frame).then(words).catch(() => []));
    return [...popups, ...(await Promise.all([words(devtools), ...inner])).flat()];
  }

  return { evaluate, look, measure, read, run, uses3d: () => has3d, missedWebGpu: () => missedWebGpu };
}
