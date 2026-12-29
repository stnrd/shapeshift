import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { PlatformPreview } from '../src/ui/sheet/PlatformPreview';
import type { StudioState } from '../src/state';

const mockPreviewAppAs = jest.fn();
const mockCloseSheet = jest.fn();
jest.mock('../src/state', () => ({
  previewAppAs: (value: unknown) => mockPreviewAppAs(value),
  closeSheet: () => mockCloseSheet(),
}));

const state = (previewPlatform: StudioState['previewPlatform'], progress: StudioState['progress'] = null) =>
  ({ previewPlatform, progress }) as StudioState;

beforeEach(() => {
  jest.clearAllMocks();
  mockPreviewAppAs.mockResolvedValue(true);
});

async function press(r: TestRenderer.ReactTestRenderer, testID: string) {
  const button = r.root.find((node) => node.props.testID === testID && typeof node.props.onPress === 'function');
  await act(async () => {
    button.props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

it('previews the selected platform and closes the sheet', async () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PlatformPreview s={state('device')} />);
  });
  await press(r, 'preview-platform-android');
  expect(mockPreviewAppAs).toHaveBeenCalledWith('android');
  expect(mockCloseSheet).toHaveBeenCalledTimes(1);
  act(() => r.unmount());
});

it('keeps the sheet open when the preview fails', async () => {
  mockPreviewAppAs.mockResolvedValue(false);
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PlatformPreview s={state('device')} />);
  });
  await press(r, 'preview-platform-ios');
  expect(mockPreviewAppAs).toHaveBeenCalledWith('ios');
  expect(mockCloseSheet).not.toHaveBeenCalled();
  act(() => r.unmount());
});

it('does not reload plugins while the agent is working', () => {
  let r!: TestRenderer.ReactTestRenderer;
  const progress = { turn: 1, step: 'writing', startedAt: 0 } as StudioState['progress'];
  act(() => {
    r = TestRenderer.create(<PlatformPreview s={state('device', progress)} />);
  });
  const button = r.root.find((node) => node.props.testID === 'preview-platform-android' && typeof node.props.onPress === 'function');
  expect(button.props.disabled).toBe(true);
  expect(button.props.accessibilityState).toEqual({ selected: false, disabled: true });
  act(() => r.unmount());
  expect(mockPreviewAppAs).not.toHaveBeenCalled();
});
