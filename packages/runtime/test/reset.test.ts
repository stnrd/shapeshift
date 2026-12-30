// Unpairing the phone (/unpair in the Studio): plugins, shell state and app data are gone without
// restarting the app, and loading the same plugin again starts from empty data. The Studio's own
// plugin (the chrome, in @studio) stays: the phone is never left without an interface.
import { describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { memoryBackend } from '../src';
import { boot, plugin } from './helpers';

const counter = plugin(`
function Home() {
  const [n, setN] = useData('count', { version: 1, initial: 0 });
  return h(View, null,
    h(Text, { testID: 'title' }, 'count ' + n),
    h(Pressable, { testID: 'add', onPress: () => setN((x) => x + 1) }, h(Text, null, 'Add')));
}`);

describe('runtime.reset', () => {
  it('unloads plugins and deletes app data in memory and in the backend', async () => {
    const backend = memoryBackend();
    const a = await boot(backend);
    await a.load('counter', counter);
    a.rt.loader.commit('counter');
    a.press('add');
    a.press('add');
    expect(a.text()).toContain('count 2');
    expect(backend.map.size).toBeGreaterThan(0);

    await act(async () => {
      await a.rt.reset();
    });

    expect(a.text()).toContain('blank');
    expect(a.rt.loader.current.size).toBe(0);
    expect(a.rt.loader.lastGood.size).toBe(0);
    expect(backend.map.size).toBe(0);
    expect(a.rt.data.record('count')).toBeNull();

    await a.load('counter', counter);
    expect(a.text()).toContain('count 0');
  });

  it('keeps the Studio\'s own plugin loaded, and nothing else', async () => {
    const a = await boot(memoryBackend());
    await a.load('@studio', plugin(`function Home() { return h(Text, { testID: 'title' }, 'chrome'); }`));
    await a.load('counter', counter);
    expect(a.text()).toContain('count 0'); // the app's screen is over the Studio's

    await act(async () => {
      await a.rt.reset();
    });

    expect([...a.rt.loader.current.keys()]).toEqual(['@studio']);
    expect(a.text()).toContain('chrome'); // still drawing the phone
    expect(a.rt.data.record('count')).toBeNull(); // the app's data went
  });
});
