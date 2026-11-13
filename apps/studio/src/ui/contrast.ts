// Picks readable status bar / header text for a background colour a plugin chose
// (ctx.ui.screen(name, C, { background })). Plugins write hex or rgb()/rgba(); anything else
// (a named colour, a typo) counts as light, which matches the white default.

function parse(color: string): [number, number, number] | null {
  const c = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(c);
  if (hex) {
    let h = hex[1]!;
    if (h.length <= 4) h = [...h].map((x) => x + x).join('');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  }
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/.exec(c);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  if (c === 'black') return [0, 0, 0];
  return null;
}

/** True when light (white) text reads better on `color` than dark text. */
export function isDark(color: string | undefined): boolean {
  if (!color) return false;
  const rgb = parse(color);
  if (!rgb) return false;
  // WCAG relative luminance; below ~0.18 white text has the better contrast.
  const lin = (v: number) => {
    const s = Math.min(255, v) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb;
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) < 0.179;
}
