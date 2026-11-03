import { summarize } from '../src/state/summary';

describe('summarize', () => {
  it('uses the first sentence as the title and the rest as details', () => {
    expect(summarize('I added a weekly view. It shows the last 7 days. Tap a day to open it.')).toEqual({
      title: 'I added a weekly view',
      details: ['It shows the last 7 days', 'Tap a day to open it'],
    });
  });

  it('skips a bare "Done." at the start', () => {
    expect(summarize('Done. The buttons are green now.')).toEqual({ title: 'The buttons are green now', details: [] });
  });

  it('keeps at most two details', () => {
    expect(summarize('A. B. C. D.').details).toEqual(['B', 'C']);
  });

  it('has a fallback title for an empty reply', () => {
    expect(summarize('')).toEqual({ title: 'Changed your app', details: [] });
  });
});
