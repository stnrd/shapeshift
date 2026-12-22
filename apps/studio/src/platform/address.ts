// The computer's address as people type or paste it, and the WebSocket URL it stands for. The
// form shows and takes just `192.168.1.5:8787`: phones don't recognise ws:// links, and some put
// http:// in front when copying one.

/** The host's default port (packages/host, --port). */
const DEFAULT_PORT = 8787;

/**
 * The WebSocket URL for a typed or pasted address, or null if it isn't one. Without a scheme it is
 * ws://, and a missing port is the host's default. http(s):// is read as ws(s)://; of several
 * schemes ("http://ws://…") the last one is the real one.
 */
export function toSocketUrl(input: string): string | null {
  let rest = input.trim();
  let scheme = '';
  for (let m; (m = rest.match(/^([a-z][a-z0-9+.-]*):\/\//i)); rest = rest.slice(m[0].length)) scheme = m[1]!.toLowerCase();
  if (!['', 'ws', 'wss', 'http', 'https'].includes(scheme)) return null;
  const m = rest.match(/^(\[[0-9a-f:.]+\]|[^\s:/?#@[\]]+)(?::(\d{1,5}))?(\/\S*)?$/i);
  if (!m || Number(m[2] ?? 1) < 1 || Number(m[2] ?? 1) > 65535) return null;
  const secure = scheme === 'wss' || scheme === 'https';
  // wss:// is a tunnel or proxy on its own port, and ws:// was written out on purpose: leave those.
  const port = m[2] ?? (secure || scheme === 'ws' ? null : DEFAULT_PORT);
  const path = m[3] && m[3] !== '/' ? m[3] : '';
  return `${secure ? 'wss' : 'ws'}://${m[1]}${port ? `:${port}` : ''}${path}`;
}

/** The address to show for a WebSocket URL; toSocketUrl() turns it back into the same URL. */
export function shownAddress(url: string): string {
  const short = url.replace(/^ws:\/\//i, '');
  return toSocketUrl(short) === url ? short : url;
}
