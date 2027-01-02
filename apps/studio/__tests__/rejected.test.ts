import { PROTOCOL } from '@shapeshift/runtime';
import { t } from '../../../packages/host/studio-seed/plugins/@studio/i18n';
import { rejectedText } from '../../../packages/host/studio-seed/plugins/@studio/rejected';

const text = (r: { reason: string; supported?: unknown }) => rejectedText(t, { t: 'reject', ...r });

describe('rejectedText', () => {
  it('a protocol reject says which side to update', () => {
    expect(text({ reason: 'protocol', supported: [PROTOCOL + 1] })).toBe('This Shapeshift app is older than Shapeshift on your computer. Update the app.');
    expect(text({ reason: 'protocol', supported: [PROTOCOL - 1] })).toBe('Shapeshift on your computer is older than this app. Update it on your computer.');
  });

  it('a protocol reject without the supported versions keeps the general text', () => {
    expect(text({ reason: 'protocol' })).toBe('This Shapeshift app and your computer speak different versions. Update one of them.');
    expect(text({ reason: 'protocol', supported: ['2'] })).toBe('This Shapeshift app and your computer speak different versions. Update one of them.');
  });

  it('an unknown reason gets the generic text', () => {
    expect(text({ reason: 'later' })).toBe('Your computer didn’t accept this phone.');
  });
});
