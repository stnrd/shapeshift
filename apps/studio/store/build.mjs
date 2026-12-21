// Builds the store screenshots from the raw device captures in ./raw:
// - ios: App Store (iPhone 6.9", 1320x2868), into fastlane/screenshots/en-US for deliver.
// - android: Google Play (9:16, 1620x2880; Play refuses anything taller than 2:1), from ./raw/android
//   into fastlane/metadata/android/en-US/images/phoneScreenshots, where fastlane supply looks.
//   Also the Play feature graphic (1024x500), into .../images/featureGraphic.png.
// Run: node apps/studio/store/build.mjs [ios|android]   (both when left out)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = join(here, '.build');
mkdirSync(tmp, { recursive: true });

const iosShots = [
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

const androidShots = [
  { ...iosShots[0], file: 'welcome.jpg', sub: 'Build real Android apps just by saying what you want.' },
  { ...iosShots[1], file: 'chat.jpg' },
  {
    file: 'library.jpg',
    theme: 'blue',
    title: 'Real apps,<br>one chat away.',
    sub: 'A food scanner, a Snake game, fireworks. Each one started as a message.',
  },
  { ...iosShots[3], file: 'checkpoints.jpg' },
];

// Sizes in px. `phone` is the outer frame on the canvas, `screen` the size of the raw captures.
const platforms = {
  ios: {
    W: 1320,
    H: 2868,
    raw: join(here, 'raw'),
    out: join(here, '../fastlane/screenshots/en-US'),
    shots: iosShots,
    phone: { top: 700, width: 988, height: 2092, radius: 156, bezel: 24, screenRadius: 132 },
    screen: { width: 1206, height: 2622, statusBar: 190 },
    blob: {
      blue: 'width:1500px;height:1500px;left:-90px;top:1250px;transform:rotate(-12deg)',
      warm: 'width:1600px;height:1600px;left:-140px;top:1500px;transform:rotate(8deg)',
    },
    statusBar: iosStatusBar,
  },
  android: {
    W: 1620,
    H: 2880,
    raw: join(here, 'raw/android'),
    out: join(here, '../fastlane/metadata/android/en-US/images/phoneScreenshots'),
    shots: androidShots,
    phone: { top: 712, width: 940, height: 2040, radius: 92, bezel: 20, screenRadius: 72 },
    screen: { width: 1080, height: 2400, statusBar: 100 },
    blob: {
      blue: 'width:1800px;height:1800px;left:-90px;top:1250px;transform:rotate(-12deg)',
      warm: 'width:1900px;height:1900px;left:-140px;top:1500px;transform:rotate(8deg)',
    },
    statusBar: androidStatusBar,
  },
};

// The Shapeshift mark: a pebble with one sharp corner (from ui/components/icons.tsx).
const MARK = 'M11 0a11 11 0 0111 11 11 11 0 01-11 11H6a6 6 0 01-6-6V11A11 11 0 0111 0z';

function chromePath() {
  const base = join(homedir(), 'Library/Caches/ms-playwright');
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort();
  const dir = join(base, dirs.at(-1));
  const arch = readdirSync(dir).find((d) => d.startsWith('chrome-mac'));
  return join(dir, arch, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
}

// The functions below run inside the page: they are pasted into its script as source.

// Wipe the real status bar (time, muted bell, battery): repaint each row
// with its own left-edge colour, so gradients behind the sheet survive.
function wipeRows(g, height, width) {
  const px = g.getImageData(24, 0, 1, height).data;
  for (let y = 0; y < height; y++) {
    g.fillStyle = 'rgba(' + px[y*4] + ',' + px[y*4+1] + ',' + px[y*4+2] + ',1)';
    g.fillRect(0, y, width, 1);
  }
}

function iosStatusBar(g) {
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
}

// 9:41 on the left, wifi, signal and a full battery on the right, camera hole in the middle.
function androidStatusBar(g) {
  g.fillStyle = '#2B2B2B';
  g.font = '500 38px Roboto, system-ui';
  g.textAlign = 'left';
  g.fillText('9:41', 66, 74);
  // Wifi: a filled wedge
  g.beginPath(); g.moveTo(886, 76); g.arc(886, 76, 34, -Math.PI * 0.75, -Math.PI * 0.25); g.closePath(); g.fill();
  // Signal: a filled triangle
  g.beginPath(); g.moveTo(926, 76); g.lineTo(960, 76); g.lineTo(960, 42); g.closePath(); g.fill();
  // Battery
  g.beginPath(); g.roundRect(984, 46, 20, 30, 4); g.fill();
  g.beginPath(); g.roundRect(989, 41, 10, 6, 2); g.fill();
  // Camera hole
  g.fillStyle = '#0E0E10';
  g.beginPath(); g.arc(540, 60, 25, 0, Math.PI * 2); g.fill();
}

function page({ W, H, raw, phone, screen, blob, statusBar }, { file, theme, title, sub, patches = [] }) {
  const img = readFileSync(join(raw, file)).toString('base64');
  const mime = file.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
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
  position: absolute; left: 50%; top: ${phone.top}px; transform: translateX(-50%);
  width: ${phone.width}px; height: ${phone.height}px; border-radius: ${phone.radius}px; padding: ${phone.bezel}px;
  background: #0E0E10;
  box-shadow: 0 0 0 4px #3A3A3E inset, 0 0 0 2px #0E0E10,
    0 80px 160px rgba(10, 10, 40, ${blue ? 0.45 : 0.28}), 0 30px 60px rgba(10, 10, 40, 0.18);
}
canvas { display: block; width: ${phone.width - 2 * phone.bezel}px; height: ${phone.height - 2 * phone.bezel}px; border-radius: ${phone.screenRadius}px; }
</style></head><body>
<svg class="blob" viewBox="0 0 22 22" style="${blue ? blob.blue : blob.warm}"><path d="${MARK}"/></svg>
<div class="copy">
  <div class="brand"><svg width="44" height="44" viewBox="0 0 22 22"><path d="${MARK}"/></svg>Shapeshift Studio</div>
  <h1>${title}</h1>
  <p>${sub}</p>
</div>
<div class="phone"><canvas id="c" width="${screen.width}" height="${screen.height}"></canvas></div>
<script>
const img = new Image();
img.onload = () => {
  const c = document.getElementById('c');
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  (${wipeRows})(g, ${screen.statusBar}, ${screen.width});
  // Paint over stray bits of UI with the background colour of each row.
  ${JSON.stringify(patches)}.forEach(([x, y0, w, h]) => {
    const bg = g.getImageData(24, y0, 1, h).data;
    for (let y = 0; y < h; y++) {
      g.fillStyle = 'rgba(' + bg[y*4] + ',' + bg[y*4+1] + ',' + bg[y*4+2] + ',1)';
      g.fillRect(x, y0 + y, w, 1);
    }
  });
  (${statusBar})(g);
  document.title = 'ready';
};
img.src = 'data:${mime};base64,${img}';
</script></body></html>`;
}

// Google Play's feature graphic: 1024x500, shown at the top of the listing. Keep the copy away from
// the edges and bottom, where Play may crop it or lay a play button over it.
function featureGraphic() {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'SFRounded'; src: url('file:///System/Library/Fonts/SFNSRounded.ttf'); font-weight: 100 900; }
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: 1024px; height: 500px; overflow: hidden; }
body { position: relative; font-family: 'SFRounded', system-ui; color: #fff; -webkit-font-smoothing: antialiased;
  background: radial-gradient(120% 120% at 15% 0%, #5A5FF5 0%, #3A3FE4 45%, #2A2EB8 100%); }
.blob { position: absolute; width: 620px; height: 620px; right: -110px; top: -40px; transform: rotate(-12deg); }
.blob path { fill: rgba(255,255,255,0.08); }
.copy { position: absolute; left: 80px; top: 110px; right: 80px; }
.brand { display: flex; align-items: center; gap: 14px; font-size: 30px; font-weight: 700; margin-bottom: 26px; opacity: 0.92; }
.brand svg path { fill: #fff; }
h1 { font-size: 78px; line-height: 1.02; font-weight: 800; letter-spacing: -0.025em; }
</style></head><body>
<svg class="blob" viewBox="0 0 22 22"><path d="${MARK}"/></svg>
<div class="copy">
  <div class="brand"><svg width="34" height="34" viewBox="0 0 22 22"><path d="${MARK}"/></svg>Shapeshift Studio</div>
  <h1>Describe an app.<br>Watch it appear.</h1>
</div>
</body></html>`;
}

function render(chrome, html, png, W, H) {
  execFileSync(chrome, [
    '--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--allow-file-access-from-files', '--virtual-time-budget=4000',
    `--window-size=${W},${H}`, `--screenshot=${png}`, `file://${html}`,
  ], { stdio: 'ignore' });
  console.log(png);
}

const only = process.argv[2];
if (only && !platforms[only]) {
  console.error(`Unknown platform "${only}". Use ios or android.`);
  process.exit(1);
}

const chrome = chromePath();
for (const [name, platform] of Object.entries(platforms)) {
  if (only && only !== name) continue;
  mkdirSync(platform.out, { recursive: true });
  platform.shots.forEach((shot, i) => {
    const html = join(tmp, `${name}-${i + 1}.html`);
    writeFileSync(html, page(platform, shot));
    const png = join(platform.out, `${i + 1}-${parse(shot.file).name}.png`);
    render(chrome, html, png, platform.W, platform.H);
  });
  if (name === 'android') {
    const html = join(tmp, 'android-feature.html');
    writeFileSync(html, featureGraphic());
    render(chrome, html, join(platform.out, '../featureGraphic.png'), 1024, 500);
  }
}
