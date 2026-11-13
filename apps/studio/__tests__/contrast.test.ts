import { isDark } from '../src/ui/contrast';

describe('isDark', () => {
  it('treats dark backgrounds as dark', () => {
    for (const c of ['#000', '#14161A', '#1e3a8aff', 'rgb(20, 22, 26)', 'rgba(0,0,0,0.9)', 'black', '#3A3FE4']) {
      expect([c, isDark(c)]).toEqual([c, true]);
    }
  });

  it('treats light backgrounds as light', () => {
    for (const c of ['#fff', '#FFFFFF', '#EDE9E2', '#FFD54F', 'rgb(240, 240, 240)']) {
      expect([c, isDark(c)]).toEqual([c, false]);
    }
  });

  it('falls back to light for missing or unknown colours', () => {
    expect(isDark(undefined)).toBe(false);
    expect(isDark('')).toBe(false);
    expect(isDark('papayawhip')).toBe(false);
    expect(isDark('#12')).toBe(false);
  });
});
