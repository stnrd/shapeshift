// shapeshift://pair?url=<ws-url>&token=<one-time token>
// The same data the QR code will carry; on the simulator: xcrun simctl openurl booted "<link>".
// Parsed by hand: RN's URL polyfill has no reliable searchParams for custom schemes.
export interface PairLink {
  url: string;
  token: string;
}

export function parsePairLink(link: string | null | undefined): PairLink | null {
  if (!link) return null;
  const m = link.match(/^shapeshift:\/\/pair\/?\?(.*)$/i);
  if (!m) return null;
  const params: Record<string, string> = {};
  for (const part of (m[1] ?? '').split('&')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      params[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
    } catch {
      return null;
    }
  }
  if (!params.url || !params.token || !/^wss?:\/\//.test(params.url)) return null;
  return { url: params.url, token: params.token };
}

