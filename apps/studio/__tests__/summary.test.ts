import { summarize } from '../../../packages/host/studio-seed/plugins/@studio/summary';

describe('summarize', () => {
  it('uses the first sentence as the title and the rest as details', () => {
    expect(summarize('I added a weekly view. It shows the last 7 days. Tap a day to open it.')).toEqual({
      title: 'I added a weekly view',
      details: ['It shows the last 7 days', 'Tap a day to open it'],
    });
  });

  it('skips a bare "Done." at the start', () => {
    expect(summarize('Done. The buttons are green now.')).toEqual({ title: 'The buttons are green now', details: [] });
    expect(summarize('Sure! Okay. All set. The list is sorted.')).toEqual({ title: 'The list is sorted', details: [] });
  });

  it('keeps a bare "Done." when nothing else was said', () => {
    expect(summarize('Done.')).toEqual({ title: 'Done', details: [] });
  });

  it('keeps at most two details', () => {
    expect(summarize('A. B. C. D.').details).toEqual(['B', 'C']);
  });

  it('has a fallback title for an empty reply', () => {
    expect(summarize('')).toEqual({ title: 'Changed your app', details: [] });
  });
});

describe('summarize a title and bullets', () => {
  it('uses the first line as the title and the bullets as details', () => {
    expect(summarize('Added a barcode scanner\n- Scan a product with the back camera\n- The last code shows under the camera')).toEqual({
      title: 'Added a barcode scanner',
      details: ['Scan a product with the back camera', 'The last code shows under the camera'],
    });
  });

  it('drops markdown and a "Title:" label', () => {
    expect(summarize('**Title: Darker buttons.**\n\n* The buttons are dark blue now.')).toEqual({ title: 'Darker buttons', details: ['The buttons are dark blue now'] });
  });

  it('keeps at most two bullets', () => {
    expect(summarize('New list\n- a\n- b\n- c').details).toEqual(['a', 'b']);
  });

  it('uses the first bullet as the title when there are only bullets', () => {
    expect(summarize('- Added a list\n- Tap to add\n- Swipe to delete\n- Drag to sort')).toEqual({ title: 'Added a list', details: ['Tap to add', 'Swipe to delete'] });
  });

  it('drops a bullet that is only markdown', () => {
    expect(summarize('New list\n- **\n- Tap to add')).toEqual({ title: 'New list', details: ['Tap to add'] });
  });
});
