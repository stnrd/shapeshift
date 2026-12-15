// Builds the App Store screenshots (iPhone 6.9", 1320x2868) from the raw
// device captures in ./raw, into fastlane/screenshots/en-US for deliver. Run: node apps/studio/store/build.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../fastlane/screenshots/en-US');
const tmp = join(here, '.build');
mkdirSync(out, { recursive: true });
mkdirSync(tmp, { recursive: true });

const W = 1320;
const H = 2868;

const shots = [
  {
    file: 'welcome.png',
    theme: 'blue',
    title: 'Describe an app.<br>Watch it appear.',
    sub: 'Build real iPhone apps just by saying what you want.',
  },
  {
    file: 'chat.png',
    theme: 'warm',
    title: 'Say it.<br><em>It gets built.</em>',
    sub: 'Shapeshift writes the code while you keep using your app.',
  },
  {
    file: 'food-scanner.png',
    theme: 'blue',
    title: 'A real app,<br>from one sentence.',
    sub: 'This food scanner came from a single message. Scan a barcode, see the Nutri-Score.',
    // Hide the sliver of the scrolled-away product photo card under the title.
    patches: [[40, 360, 300, 60]],
  },
  {
    file: 'checkpoints.png',
    theme: 'warm',
    title: 'Every change,<br>saved.',
    sub: 'Not quite right? Jump back to any checkpoint in one tap.',
  },
];

// The Shapeshift mark: a pebble with one sharp corner (from ui/components/icons.tsx).
const MARK = 'M11 0a11 11 0 0111 11 11 11 0 01-11 11H6a6 6 0 01-6-6V11A11 11 0 0111 0z';

function chromePath() {
  const base = join(homedir(), 'Library/Caches/ms-playwright');
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort();
  const dir = join(base, dirs.at(-1));
  const arch = readdirSync(dir).find((d) => d.startsWith('chrome-mac'));
  return join(dir, arch, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
}

function page({ file, theme, title, sub, patches = [] }) {
  const img = readFileSync(join(here, 'raw', file)).toString('base64');
  const blue = theme === 'blue';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'SFRounded'; src: url('file:///System/Library/Fonts/SFNSRounded.ttf'); font-weight: 100 900; }
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
body {
  position: relative;
  font-family: 'SFRounded', system-ui;
  background: ${blue
    ? 'radial-gradient(120% 70% at 20% 0%, #5A5FF5 0%, #3A3FE4 45%, #2A2EB8 100%)'
    : 'radial-gradient(120% 70% at 80% 0%, #F6F3EE 0%, #EDE9E2 55%, #E3DDD3 100%)'};
  color: ${blue ? '#FFFFFF' : '#24221F'};
  -webkit-font-smoothing: antialiased;
}
.blob { position: absolute; }
.blob path { fill: ${blue ? 'rgba(255,255,255,0.08)' : '#3A3FE4'}; }
.copy { position: absolute; left: 100px; right: 100px; top: 150px; }
.brand { display: flex; align-items: center; gap: 18px; font-size: 40px; font-weight: 700;
  letter-spacing: -0.01em; margin-bottom: 44px; opacity: ${blue ? 0.92 : 1}; }
.brand svg path { fill: ${blue ? '#FFFFFF' : '#3A3FE4'}; }
h1 { font-size: 112px; line-height: 1.02; font-weight: 800; letter-spacing: -0.025em; }
h1 em { font-style: normal; color: #3A3FE4; }
p { margin-top: 32px; font-size: 46px; line-height: 1.25; font-weight: 500;
  letter-spacing: -0.01em; opacity: ${blue ? 0.82 : 0.68}; max-width: 1040px; text-wrap: balance; }
.phone {
  position: absolute; left: 50%; top: 700px; transform: translateX(-50%);
  width: 988px; height: 2092px; border-radius: 156px; padding: 24px;
  background: #0E0E10;
  box-shadow: 0 0 0 4px #3A3A3E inset, 0 0 0 2px #0E0E10,
    0 80px 160px rgba(10, 10, 40, ${blue ? 0.45 : 0.28}), 0 30px 60px rgba(10, 10, 40, 0.18);
}
canvas { display: block; width: 940px; height: 2044px; border-radius: 132px; }
</style></head><body>
<svg class="blob" viewBox="0 0 22 22" style="${blue
    ? 'width:1500px;height:1500px;left:-90px;top:1250px;transform:rotate(-12deg)'
    : 'width:1600px;height:1600px;left:-140px;top:1500px;transform:rotate(8deg)'}"><path d="${MARK}"/></svg>
<div class="copy">
  <div class="brand"><svg width="44" height="44" viewBox="0 0 22 22"><path d="${MARK}"/></svg>Shapeshift Studio</div>
  <h1>${title}</h1>
  <p>${sub}</p>
</div>
<div class="phone"><canvas id="c" width="1206" height="2622"></canvas></div>
<script>
const img = new Image();
img.onload = () => {
  const c = document.getElementById('c');
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  // Wipe the real status bar (time, muted bell, 76% battery): repaint each row
  // with its own left-edge colour, so gradients behind the sheet survive.
  const px = g.getImageData(24, 0, 1, 190).data;
  for (let y = 0; y < 190; y++) {
    g.fillStyle = 'rgba(' + px[y*4] + ',' + px[y*4+1] + ',' + px[y*4+2] + ',1)';
    g.fillRect(0, y, 1206, 1);
  }
  // Paint over stray bits of UI with the background colour of each row.
  ${JSON.stringify(patches)}.forEach(([x, y0, w, h]) => {
    const bg = g.getImageData(24, y0, 1, h).data;
    for (let y = 0; y < h; y++) {
      g.fillStyle = 'rgba(' + bg[y*4] + ',' + bg[y*4+1] + ',' + bg[y*4+2] + ',1)';
      g.fillRect(x, y0 + y, w, 1);
    }
  });
  // A clean status bar: 9:41, full signal, wifi, full battery.
  g.fillStyle = '#000';
  g.font = '600 54px system-ui';
  g.textAlign = 'center';
  g.fillText('9:41', 196, 116);
  // Signal
  [[0, 20], [1, 30], [2, 40], [3, 50]].forEach(([i, h]) => {
    g.beginPath(); g.roundRect(848 + i * 16, 114 - h, 11, h, 3); g.fill();
  });
  // Wifi: two arcs and a dot
  g.lineWidth = 9; g.lineCap = 'round'; g.strokeStyle = '#000';
  [38, 22].forEach((r) => { g.beginPath(); g.arc(952, 112, r, -Math.PI * 0.75, -Math.PI * 0.25); g.stroke(); });
  g.beginPath(); g.arc(952, 106, 7, 0, Math.PI * 2); g.fill();
  // Battery
  g.globalAlpha = 0.35; g.lineWidth = 4; g.strokeStyle = '#000';
  g.beginPath(); g.roundRect(1002, 76, 72, 38, 12); g.stroke();
  g.beginPath(); g.roundRect(1078, 88, 6, 14, 3); g.fill();
  g.globalAlpha = 1;
  g.beginPath(); g.roundRect(1008, 82, 60, 26, 7); g.fill();
  // Dynamic Island
  g.beginPath(); g.roundRect(417, 34, 372, 110, 55); g.fill();
  document.title = 'ready';
};
img.src = 'data:image/png;base64,${img}';
</script></body></html>`;
}

const chrome = chromePath();
shots.forEach((shot, i) => {
  const html = join(tmp, `${i + 1}.html`);
  writeFileSync(html, page(shot));
  const png = join(out, `${i + 1}-${shot.file}`);
  execFileSync(chrome, [
    '--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--allow-file-access-from-files', '--virtual-time-budget=4000',
    `--window-size=${W},${H}`, `--screenshot=${png}`, `file://${html}`,
  ], { stdio: 'ignore' });
  console.log(png);
});
