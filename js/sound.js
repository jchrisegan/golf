// Small synthesized sound effects. No audio files, so nothing to download.
let ctx = null;
let enabled = true;

export function setSoundEnabled(on) {
  enabled = !!on;
}

// iOS only allows audio after a touch, so this is called from the first tap.
export function unlockAudio() {
  const ac = audio();
  if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
}

function audio() {
  if (ctx) return ctx;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

function ready() {
  if (!enabled) return null;
  const ac = audio();
  if (!ac || ac.state !== 'running') return null;
  return ac;
}

function tone(freq, start, dur, gain, type = 'sine') {
  const ac = ready();
  if (!ac) return;
  const t = ac.currentTime + start;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(amp).connect(ac.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function swish(dur, freq, gain) {
  const ac = ready();
  if (!ac) return;
  const frames = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buffer = ac.createBuffer(1, frames, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 2;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 0.8;
  const amp = ac.createGain();
  amp.gain.value = gain;
  src.connect(filter).connect(amp).connect(ac.destination);
  src.start();
}

export const sfx = {
  tap() { tone(540, 0, 0.05, 0.05, 'triangle'); },
  draw() { swish(0.09, 3000, 0.35); },
  flip() { swish(0.1, 2200, 0.4); },
  place() { swish(0.13, 1100, 0.45); tone(150, 0, 0.09, 0.12); },
  turn() { tone(720, 0, 0.09, 0.045); },
  pair() { tone(880, 0, 0.2, 0.1); tone(1318.5, 0.09, 0.32, 0.1); },
  out() { tone(659.3, 0, 0.16, 0.1); tone(784, 0.13, 0.16, 0.1); tone(1046.5, 0.26, 0.34, 0.1); },
  reveal() { [0, 0.07, 0.14, 0.21].forEach((d) => setTimeout(() => swish(0.09, 2400, 0.3), d * 1000)); },
  win() { [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => tone(f, i * 0.11, 0.4, 0.1)); },
};
