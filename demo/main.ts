import { Viewer360, type HotspotConfig } from '../src/index';

// ------------------------------------------------------------ panoramas
// The panoramas are painted on a canvas so the demo works offline. They carry
// a degree grid and direction labels, which makes it easy to see that the
// image isn't mirrored and that hotspots stay glued to their spot.

const W = 2048;
const H = 1024;
const px = (yaw: number): number => (yaw / 360 + 0.5) * W;
const py = (pitch: number): number => (0.5 - pitch / 180) * H;

interface Palette {
  skyTop: string;
  skyHorizon: string;
  groundHorizon: string;
  groundBottom: string;
  grid: string;
  text: string;
}

type Decorate = (ctx: CanvasRenderingContext2D) => void;

function paintPanorama(
  palette: Palette,
  targets: Array<{ yaw: number; pitch: number }>,
  decorate: Decorate,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, H / 2);
  sky.addColorStop(0, palette.skyTop);
  sky.addColorStop(1, palette.skyHorizon);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H / 2);
  const ground = ctx.createLinearGradient(0, H / 2, 0, H);
  ground.addColorStop(0, palette.groundHorizon);
  ground.addColorStop(1, palette.groundBottom);
  ctx.fillStyle = ground;
  ctx.fillRect(0, H / 2, W, H / 2);

  decorate(ctx);

  // Grid: a meridian and a parallel every 30°.
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let yaw = -180; yaw <= 180; yaw += 30) {
    ctx.moveTo(px(yaw), 0);
    ctx.lineTo(px(yaw), H);
  }
  for (let pitch = -60; pitch <= 60; pitch += 30) {
    ctx.moveTo(0, py(pitch));
    ctx.lineTo(W, py(pitch));
  }
  ctx.stroke();

  // Labels. ±180° is drawn on both edges so it also shows the seam is clean.
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const names: Record<number, string> = { 0: 'FRONT', 90: 'RIGHT', 180: 'BACK', [-90]: 'LEFT', [-180]: 'BACK' };
  for (let yaw = -180; yaw <= 180; yaw += 30) {
    ctx.font = '600 22px system-ui, sans-serif';
    ctx.fillText(`${yaw === -180 ? 180 : yaw}°`, px(yaw), py(-7));
    const name = names[yaw];
    if (name) {
      ctx.font = '700 44px system-ui, sans-serif';
      ctx.fillText(name, px(yaw), py(9));
    }
  }

  // A bullseye under every hotspot.
  ctx.strokeStyle = palette.text;
  ctx.lineWidth = 3;
  for (const t of targets) {
    for (const r of [10, 22, 34]) {
      ctx.beginPath();
      ctx.arc(px(t.yaw), py(t.pitch), r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  return canvas;
}

/** Small deterministic PRNG so the night sky looks the same on every load. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function glow(ctx: CanvasRenderingContext2D, yaw: number, pitch: number, radius: number, color: string): void {
  const x = px(yaw);
  const y = py(pitch);
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color);
  g.addColorStop(0.25, color);
  g.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

const dayHotspots: HotspotConfig[] = [
  { id: 'to-night', yaw: 40, pitch: -5, target: 'night', targetView: { yaw: -140 }, tooltip: 'Go to the night scene' },
  {
    id: 'sun-info',
    yaw: -30,
    pitch: 12,
    type: 'info',
    tooltip: 'An info hotspot. Hover or focus shows this tooltip; a click or tap keeps it open.',
  },
  {
    id: 'spin',
    yaw: 120,
    pitch: 0,
    type: 'custom',
    tooltip: 'Custom action: turn around',
    onClick: (_hotspot, viewer) => {
      void viewer.setView({ yaw: viewer.getView().yaw + 180 }, { duration: 1200 });
    },
  },
];

const nightHotspots: HotspotConfig[] = [
  { id: 'to-day', yaw: -140, pitch: -5, target: 'day', targetView: { yaw: 40 }, tooltip: 'Back to the day scene' },
  { id: 'moon-info', yaw: 60, pitch: 40, type: 'info', tooltip: 'The moon', tooltipMode: 'always' },
  {
    id: 'pin',
    yaw: -20,
    pitch: -15,
    type: 'custom',
    label: 'Custom element hotspot',
    element: () => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pin';
      el.textContent = 'Custom element';
      return el;
    },
  },
];

const day = paintPanorama(
  {
    skyTop: '#2f6fc4',
    skyHorizon: '#cfe6f7',
    groundHorizon: '#8fbf6a',
    groundBottom: '#2f5d2a',
    grid: 'rgba(255, 255, 255, 0.35)',
    text: '#10233b',
  },
  dayHotspots,
  (ctx) => glow(ctx, -60, 40, 110, 'rgba(255, 244, 200, 1)'),
);

const night = paintPanorama(
  {
    skyTop: '#05060f',
    skyHorizon: '#27305c',
    groundHorizon: '#1b2133',
    groundBottom: '#07080d',
    grid: 'rgba(140, 170, 255, 0.3)',
    text: '#dfe6ff',
  },
  nightHotspots,
  (ctx) => {
    const random = mulberry32(360);
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 500; i++) {
      const x = random() * W;
      const y = random() * (H / 2 - 12);
      ctx.globalAlpha = 0.35 + random() * 0.65;
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.globalAlpha = 1;
    glow(ctx, 60, 40, 60, 'rgba(240, 240, 255, 1)');
  },
);

// ------------------------------------------------------------ soundscapes
// Generated as WAV files for the same reason: the demo needs no assets.

const RATE = 22050;

function wavUrl(seconds: number, sample: (t: number, random: () => number) => number): string {
  const n = Math.round(seconds * RATE);
  const buffer = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buffer);
  const text = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i));
  };
  text(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, n * 2, true);
  const random = mulberry32(7);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-1, Math.min(1, sample(i / RATE, random)));
    v.setInt16(44 + i * 2, x * 32767, true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

const LOOP = 8; // seconds; all modulation below is periodic over the loop

// Day: wind (low-passed noise swelling and fading) with an occasional chirp.
let wind = 0;
const daySound = wavUrl(LOOP, (t, random) => {
  wind += 0.04 * (random() * 2 - 1 - wind);
  const gust = 0.55 + 0.45 * Math.sin((2 * Math.PI * t) / LOOP) * Math.sin((2 * Math.PI * 3 * t) / LOOP);
  let chirp = 0;
  for (const start of [1.3, 1.55, 5.2, 5.4, 5.6]) {
    const dt = t - start;
    if (dt > 0 && dt < 0.12) {
      const f = 3200 + 9000 * dt;
      chirp += 0.25 * Math.sin(2 * Math.PI * f * dt) * Math.sin((Math.PI * dt) / 0.12);
    }
  }
  return wind * 3 * gust + chirp;
});

// Night: crickets (a 4.4 kHz tone in short pulses, in groups of three).
const nightSound = wavUrl(LOOP, (t) => {
  const group = t % 0.8;
  const pulse = group < 0.18 && group % 0.06 < 0.035 ? Math.sin((Math.PI * (group % 0.06)) / 0.035) : 0;
  const swell = 0.6 + 0.4 * Math.sin((2 * Math.PI * t) / LOOP);
  return 0.3 * pulse * swell * Math.sin(2 * Math.PI * 4400 * t);
});

// ------------------------------------------------------------ viewer

const viewer = new Viewer360('#pano', {
  scenes: [
    { id: 'day', title: 'Day', src: day, hotspots: dayHotspots, sound: { src: daySound, volume: 0.8 } },
    { id: 'night', title: 'Night', src: night, hotspots: nightHotspots, sound: { src: nightSound, volume: 0.5 } },
  ],
});

// Handy for poking at the API from the browser console.
(window as unknown as { viewer: Viewer360 }).viewer = viewer;

// ------------------------------------------------------------ UI

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const sceneButtons = $<HTMLDivElement>('#scenes');
const logList = $<HTMLUListElement>('#log');
const hud = $<HTMLDivElement>('#hud');
const dropCheckbox = $<HTMLInputElement>('#drop');
const fileInput = $<HTMLInputElement>('#file');
const autoRotateButton = $<HTMLButtonElement>('#autorotate');
const soundCheckbox = $<HTMLInputElement>('#sound');
const volumeSlider = $<HTMLInputElement>('#volume');
const soundHint = $<HTMLParagraphElement>('#sound-hint');

// On a phone the panel would cover most of the panorama, so start collapsed.
if (window.innerWidth < 640) $<HTMLDetailsElement>('.panel').open = false;

function log(text: string): void {
  const li = document.createElement('li');
  li.textContent = text;
  logList.prepend(li);
  while (logList.childElementCount > 30) logList.lastElementChild!.remove();
  console.log(`[demo] ${text}`);
}

function renderSceneButtons(): void {
  sceneButtons.replaceChildren(
    ...viewer.getScenes().map((scene) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = scene.title ?? scene.id;
      button.setAttribute('aria-pressed', String(scene === viewer.getCurrentScene()));
      button.addEventListener('click', () => {
        viewer.loadScene(scene.id).catch(() => {
          /* logged through the 'error' event */
        });
      });
      return button;
    }),
  );
}
renderSceneButtons();

viewer.on('ready', ({ scene }) => log(`ready: ${scene.id}`));
viewer.on('scenechange', ({ scene, previousScene }) => {
  renderSceneButtons();
  log(`scenechange: ${previousScene?.id ?? '(none)'} → ${scene.id}`);
});
viewer.on('hotspotclick', ({ hotspot }) => log(`hotspotclick: ${hotspot.id} (${hotspot.type})`));
viewer.on('audioblocked', ({ scene }) => {
  log(`audioblocked: ${scene.id}`);
  soundHint.hidden = false;
});
document.addEventListener('pointerdown', () => (soundHint.hidden = true), { once: true });
viewer.on('error', ({ error, sceneId }) => {
  log(`error${sceneId ? ` in ${sceneId}` : ''}: ${error instanceof Error ? error.message : String(error)}`);
});

const showView = ({ yaw, pitch, fov }: { yaw: number; pitch: number; fov: number }): void => {
  hud.textContent = `yaw ${yaw.toFixed(1)}°  pitch ${pitch.toFixed(1)}°  fov ${fov.toFixed(0)}°`;
};
viewer.on('viewchange', showView);
showView(viewer.getView());

// Authoring helper: the logged line can be pasted straight into a hotspot config.
viewer.on('click', ({ yaw, pitch }) => {
  const position = `yaw: ${yaw.toFixed(1)}, pitch: ${pitch.toFixed(1)}`;
  log(`{ ${position} }`);
  if (dropCheckbox.checked) {
    viewer.addHotspot({ yaw, pitch, type: 'info', tooltip: position });
  }
});

let photoCount = 0;
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  const id = `photo-${++photoCount}`;
  viewer.addScene({ id, title: file.name, src: URL.createObjectURL(file) });
  renderSceneButtons();
  viewer.loadScene(id).catch(() => {
    /* logged through the 'error' event */
  });
  fileInput.value = '';
});

autoRotateButton.addEventListener('click', () => {
  const on = autoRotateButton.getAttribute('aria-pressed') !== 'true';
  autoRotateButton.setAttribute('aria-pressed', String(on));
  viewer.setAutoRotate(on ? 8 : 0);
});

soundCheckbox.checked = viewer.isAudioEnabled();
soundCheckbox.addEventListener('change', () => viewer.setAudioEnabled(soundCheckbox.checked));
volumeSlider.value = String(viewer.getVolume() * 100);
volumeSlider.addEventListener('input', () => viewer.setVolume(Number(volumeSlider.value) / 100));

$<HTMLButtonElement>('#fullscreen').addEventListener('click', () => {
  void viewer.toggleFullscreen();
});
