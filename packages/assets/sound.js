// 无头音效合成工具：基于 jsfxr（Unlicense）的波形与包络算法，纯 JS 离线生成 16-bit PCM WAV。
// 相同预设、种子和参数在任意平台上产出完全一致的字节。
import fs from 'node:fs';
import path from 'node:path';
import { assetAuthor, resolveInside, upsertCredit } from './path.js';

// 确定性伪随机数（Mulberry32）
function createRng(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const defaults = () => ({
  wave_type: 0, // 0 方波，1 锯齿波，2 正弦波，3 噪声
  p_env_attack: 0,
  p_env_sustain: 0.3,
  p_env_punch: 0,
  p_env_decay: 0.4,
  p_base_freq: 0.3,
  p_freq_limit: 0,
  p_freq_ramp: 0,
  p_freq_dramp: 0,
  p_vib_strength: 0,
  p_vib_speed: 0,
  p_arp_mod: 0,
  p_arp_speed: 0,
  p_duty: 0,
  p_duty_ramp: 0,
  p_repeat_speed: 0,
  p_lpf_freq: 1,
  p_lpf_ramp: 0,
  p_lpf_resonance: 0,
  p_hpf_freq: 0,
  p_hpf_ramp: 0,
  sound_vol: 0.5,
  sample_rate: 22050
});

export const presets = {
  pickup(rnd) {
    const p = defaults();
    p.p_base_freq = 0.4 + rnd() * 0.5;
    p.p_env_sustain = rnd() * 0.1;
    p.p_env_decay = 0.1 + rnd() * 0.4;
    p.p_env_punch = 0.3 + rnd() * 0.3;
    if (rnd() < 0.5) {
      p.p_arp_speed = 0.5 + rnd() * 0.2;
      p.p_arp_mod = 0.2 + rnd() * 0.4;
    }
    return p;
  },
  laser(rnd) {
    const p = defaults();
    p.wave_type = Math.floor(rnd() * 3);
    if (p.wave_type === 2 && rnd() < 0.5) p.wave_type = Math.floor(rnd() * 2);
    p.p_base_freq = 0.5 + rnd() * 0.5;
    p.p_freq_limit = Math.max(0.2, p.p_base_freq - 0.2 - rnd() * 0.6);
    p.p_freq_ramp = -0.15 - rnd() * 0.2;
    if (rnd() < 0.33) {
      p.p_base_freq = 0.3 + rnd() * 0.6;
      p.p_freq_limit = rnd() * 0.1;
      p.p_freq_ramp = -0.35 - rnd() * 0.3;
    }
    p.p_duty = rnd() < 0.5 ? rnd() * 0.5 : 0.4 + rnd() * 0.5;
    p.p_duty_ramp = rnd() < 0.5 ? rnd() * 0.2 : 0;
    p.p_env_sustain = 0.1 + rnd() * 0.2;
    p.p_env_decay = rnd() * 0.4;
    if (rnd() < 0.5) p.p_env_punch = rnd() * 0.3;
    if (rnd() < 0.33) p.p_hpf_freq = rnd() * 0.3;
    return p;
  },
  explosion(rnd) {
    const p = defaults();
    p.wave_type = 3;
    p.p_base_freq = rnd() < 0.5 ? 0.1 + rnd() * 0.4 : 0.2 + rnd() * 0.7;
    p.p_freq_ramp = rnd() < 0.5 ? -0.1 + rnd() * 0.4 : -0.2 - rnd() * 0.2;
    p.p_base_freq *= p.p_base_freq;
    if (rnd() < 0.2) p.p_freq_ramp = 0;
    if (rnd() < 0.33) p.p_repeat_speed = 0.3 + rnd() * 0.5;
    p.p_env_sustain = 0.1 + rnd() * 0.3;
    p.p_env_decay = rnd() * 0.5;
    p.p_env_punch = 0.2 + rnd() * 0.6;
    if (rnd() < 0.5) {
      p.p_vib_strength = rnd() * 0.7;
      p.p_vib_speed = rnd() * 0.6;
    }
    if (rnd() < 0.33) {
      p.p_arp_speed = 0.6 + rnd() * 0.3;
      p.p_arp_mod = 0.8 - rnd() * 1.6;
    }
    return p;
  },
  powerup(rnd) {
    const p = defaults();
    p.wave_type = rnd() < 0.5 ? 1 : 0;
    if (p.wave_type === 0) p.p_duty = rnd() * 0.6;
    p.p_base_freq = 0.2 + rnd() * 0.3;
    p.p_freq_ramp = 0.1 + rnd() * 0.4;
    p.p_repeat_speed = rnd() < 0.5 ? 0.4 + rnd() * 0.4 : 0;
    p.p_env_sustain = rnd() * 0.4;
    p.p_env_decay = 0.1 + rnd() * 0.4;
    return p;
  },
  hit(rnd) {
    const p = defaults();
    p.wave_type = Math.floor(rnd() * 3);
    if (p.wave_type === 2) p.wave_type = 3;
    if (p.wave_type === 0) p.p_duty = rnd() * 0.6;
    p.p_base_freq = 0.2 + rnd() * 0.6;
    p.p_freq_ramp = -0.3 - rnd() * 0.4;
    p.p_env_sustain = rnd() * 0.1;
    p.p_env_decay = 0.1 + rnd() * 0.2;
    if (rnd() < 0.5) p.p_hpf_freq = rnd() * 0.3;
    return p;
  },
  jump(rnd) {
    const p = defaults();
    p.wave_type = 0;
    p.p_duty = rnd() * 0.6;
    p.p_base_freq = 0.3 + rnd() * 0.3;
    p.p_freq_ramp = 0.1 + rnd() * 0.2;
    p.p_env_sustain = 0.1 + rnd() * 0.3;
    p.p_env_decay = 0.1 + rnd() * 0.2;
    if (rnd() < 0.5) p.p_hpf_freq = rnd() * 0.3;
    if (rnd() < 0.5) p.p_lpf_freq = 1 - rnd() * 0.6;
    return p;
  },
  blip(rnd) {
    const p = defaults();
    p.wave_type = Math.floor(rnd() * 2);
    if (p.wave_type === 0) p.p_duty = rnd() * 0.6;
    p.p_base_freq = 0.2 + rnd() * 0.4;
    p.p_env_sustain = 0.1 + rnd() * 0.1;
    p.p_env_decay = rnd() * 0.2;
    p.p_hpf_freq = 0.1;
    return p;
  },
  click(rnd) {
    const p = defaults();
    p.wave_type = 2;
    p.p_base_freq = 0.45 + rnd() * 0.25;
    p.p_freq_ramp = 0.05 + rnd() * 0.1;
    p.p_env_sustain = 0.02 + rnd() * 0.04;
    p.p_env_decay = 0.04 + rnd() * 0.06;
    return p;
  },
  synth(rnd) {
    const p = defaults();
    p.wave_type = 2;
    p.p_base_freq = 0.25 + rnd() * 0.35;
    p.p_env_attack = 0.05 + rnd() * 0.15;
    p.p_env_sustain = 0.15 + rnd() * 0.25;
    p.p_env_decay = 0.2 + rnd() * 0.35;
    p.p_vib_strength = 0.1 + rnd() * 0.25;
    p.p_vib_speed = 0.2 + rnd() * 0.3;
    return p;
  }
};

export const presetNames = Object.keys(presets);

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

// sfxr 合成核心，输出 [-1, 1] 浮点采样数组
function synthesize(rawParams, noiseSeed = 1) {
  const p = { ...defaults(), ...rawParams };
  const rate = p.sample_rate === 44100 ? 44100 : 22050;
  const noiseRng = createRng(noiseSeed ^ 0x9E3779B9);
  const noiseBuffer = Float32Array.from({ length: 32 }, () => noiseRng() * 2 - 1);

  let fperiod, fmaxperiod, fslide, fdslide, squareDuty, squareSlide, arpMod, arpLimit;
  const reset = () => {
    fperiod = 100 / (p.p_base_freq * p.p_base_freq + 0.001);
    fmaxperiod = 100 / (p.p_freq_limit * p.p_freq_limit + 0.001);
    fslide = 1 - Math.pow(p.p_freq_ramp, 3) * 0.01;
    fdslide = -Math.pow(p.p_freq_dramp, 3) * 0.000001;
    squareDuty = 0.5 - p.p_duty * 0.5;
    squareSlide = -p.p_duty_ramp * 0.00005;
    arpMod = p.p_arp_mod >= 0 ? 1 - Math.pow(p.p_arp_mod, 2) * 0.9 : 1 + Math.pow(p.p_arp_mod, 2) * 10;
    arpLimit = p.p_arp_speed === 1 ? 0 : Math.floor(Math.pow(1 - p.p_arp_speed, 2) * 20000 + 32);
  };
  reset();

  const envLength = [
    Math.floor(p.p_env_attack * p.p_env_attack * 100000),
    Math.floor(p.p_env_sustain * p.p_env_sustain * 100000),
    Math.floor(p.p_env_decay * p.p_env_decay * 100000)
  ];
  const total44k = clamp(envLength[0] + envLength[1] + envLength[2], 440, 44100 * 6);
  const step = rate === 44100 ? 1 : 2;

  let fltp = 0, fltdp = 0;
  let fltw = Math.pow(clamp(p.p_lpf_freq, 0, 1), 3) * 0.1;
  const fltwD = 1 + p.p_lpf_ramp * 0.0001;
  const fltdmp = clamp(5 / (1 + Math.pow(clamp(p.p_lpf_resonance, 0, 1), 2) * 20) * (0.01 + fltw), 0, 0.8);
  let flthp = Math.pow(clamp(p.p_hpf_freq, 0, 1), 2) * 0.1;
  const flthpD = 1 + p.p_hpf_ramp * 0.0003;
  let fltphp = 0;

  let vibPhase = 0;
  const vibSpeed = Math.pow(p.p_vib_speed, 2) * 0.01;
  const vibAmp = p.p_vib_strength * 0.5;

  const repLimit = p.p_repeat_speed === 0 ? 0 : Math.floor(Math.pow(1 - p.p_repeat_speed, 2) * 20000) + 32;
  let repTime = 0, arpTime = 0, envStage = 0, envTime = 0, phase = 0;

  const out = [];
  const gain = clamp(p.sound_vol, 0.05, 1);

  for (let i = 0; i < total44k; i++) {
    if (repLimit && ++repTime >= repLimit) {
      repTime = 0;
      reset();
    }
    if (arpLimit && ++arpTime >= arpLimit) {
      arpLimit = 0;
      fperiod *= arpMod;
    }

    fslide += fdslide;
    fperiod *= fslide;
    if (fperiod > fmaxperiod) {
      fperiod = fmaxperiod;
      if (p.p_freq_limit > 0) break;
    }

    let rfperiod = fperiod;
    if (vibAmp > 0) {
      vibPhase += vibSpeed;
      rfperiod = fperiod * (1 + Math.sin(vibPhase) * vibAmp);
    }
    const period = Math.max(8, Math.floor(rfperiod));
    squareDuty = clamp(squareDuty + squareSlide, 0, 0.5);

    while (envStage < 3 && envTime >= envLength[envStage]) {
      envTime = 0;
      envStage += 1;
    }
    if (envStage >= 3) break;
    let envVol = 0;
    if (envStage === 0) envVol = envLength[0] ? envTime / envLength[0] : 1;
    else if (envStage === 1) envVol = 1 + Math.pow(1 - envTime / Math.max(1, envLength[1]), 1) * 2 * p.p_env_punch;
    else envVol = 1 - envTime / Math.max(1, envLength[2]);
    envTime += 1;

    let ssample = 0;
    for (let si = 0; si < 8; si++) {
      phase += 1;
      if (phase >= period) {
        phase %= period;
        if (p.wave_type === 3) {
          for (let n = 0; n < 32; n++) noiseBuffer[n] = noiseRng() * 2 - 1;
        }
      }
      const fp = phase / period;
      let sample = 0;
      if (p.wave_type === 0) sample = fp < squareDuty ? 0.5 : -0.5;
      else if (p.wave_type === 1) sample = 1 - fp * 2;
      else if (p.wave_type === 2) sample = Math.sin(fp * 2 * Math.PI);
      else sample = noiseBuffer[Math.floor(phase * 32 / period) & 31];

      const pp = fltp;
      fltw = clamp(fltw * fltwD, 0, 0.1);
      if (p.p_lpf_freq !== 1) {
        fltdp += (sample - fltp) * fltw;
        fltdp -= fltdp * fltdmp;
      } else {
        fltp = sample;
        fltdp = 0;
      }
      fltp += fltdp;

      fltphp += fltp - pp;
      fltphp -= fltphp * flthp;
      flthp = clamp(flthp * flthpD, 0.00001, 0.1);
      ssample += fltphp;
    }
    if (i % step === 0) {
      out.push(clamp((ssample / 8) * envVol * gain * 0.4, -1, 1));
    }
  }
  return { rate, samples: Float32Array.from(out) };
}

// 编码标准 16-bit PCM 单声道 WAV
export function encodeWav(samples, rate = 22050) {
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    const v = clamp(samples[i], -1, 1);
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

export function makeSound({ dir, file, preset = 'blip', seed = 1, params = {}, credit = true } = {}) {
  if (!Object.hasOwn(presets, preset)) {
    throw Error(`不认识的音效预设 ${preset}，可选：${presetNames.join('、')}`);
  }
  if (!/\.wav$/i.test(file ?? '')) throw Error('输出文件必须以 .wav 结尾');
  const target = resolveInside(dir, file);
  const base = presets[preset](createRng(seed));
  const merged = { ...base, ...params };
  const { rate, samples } = synthesize(merged, seed);
  const wav = encodeWav(samples, rate);

  fs.mkdirSync(path.dirname(target.full), { recursive: true });
  fs.writeFileSync(target.full, wav);

  let creditUpdated = false;
  if (credit) {
    const note = typeof credit === 'string' ? credit : `${preset} 预设（seed=${seed}）`;
    creditUpdated = upsertCredit(target.root, target.rel, {
      name: path.basename(target.rel, '.wav'),
      author: assetAuthor(target.root),
      license: 'CC0-1.0',
      source: 'https://github.com/chr15m/jsfxr',
      changes: `由 sound_make 生成：${note}`
    });
  }
  return {
    file: target.full,
    rel: target.rel,
    preset,
    seed,
    bytes: wav.length,
    sampleRate: rate,
    durationMs: Math.round((samples.length / rate) * 1000),
    creditUpdated
  };
}
