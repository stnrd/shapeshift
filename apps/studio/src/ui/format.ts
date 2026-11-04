import { uiLocale } from '../i18n';

const pad = (n: number) => String(n).padStart(2, '0');

/** "12:04" today, "Mon 18:20" this week, "3 Nov" before that (in the UI's language). */
export function when(at: number, now = Date.now()): string {
  const d = new Date(at);
  const today = new Date(now);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === today.toDateString()) return time;
  if (now - at < 6 * 24 * 3600 * 1000) return `${d.toLocaleDateString(uiLocale(), { weekday: 'short' })} ${time}`;
  return d.toLocaleDateString(uiLocale(), { day: 'numeric', month: 'short' });
}

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
