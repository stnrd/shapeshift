// Throwaway projects for tests, here and in packages/host.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projects: string[] = [];
/** Remove every project made by this test file (call from afterAll). */
export const removeProjects = () => {
  for (const w of projects.splice(0)) rmSync(w, { recursive: true, force: true });
};

/**
 * A new project with shapeshift.json, and the fake npm packages the fixtures import:
 * tiny-format (pure JS), fake-haptics and fake-camera (native: they have an ios/ folder).
 */
export function makeProject(config: object = { fingerprint: { runtime: 'studio-0.1' } }) {
  const dir = mkdtempSync(join(tmpdir(), 'shapeshift-test-'));
  projects.push(dir);
  writeFileSync(join(dir, 'shapeshift.json'), JSON.stringify(config));
  const pkg = (name: string, main: string, native = false) => {
    const p = join(dir, 'node_modules', name);
    mkdirSync(native ? join(p, 'ios') : p, { recursive: true });
    writeFileSync(join(p, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
    writeFileSync(join(p, 'index.js'), main);
  };
  pkg('tiny-format', 'exports.reps = (n) => n === 1 ? "1 rep" : n + " reps"\n');
  pkg('fake-haptics', 'module.exports = {}\n', true);
  pkg('fake-camera', 'module.exports = {}\n', true);
  return {
    dir,
    /** Write plugins/<name>/index.tsx from source text. */
    write(name: string, source: string) {
      mkdirSync(join(dir, 'plugins', name), { recursive: true });
      writeFileSync(join(dir, 'plugins', name, 'index.tsx'), source);
    },
    /** Copy a fixture file to plugins/<name>/index.tsx. */
    copy(name: string, fixturePath: string) {
      mkdirSync(join(dir, 'plugins', name), { recursive: true });
      cpSync(fileURLToPath(new URL('./fixtures/' + fixturePath, import.meta.url)), join(dir, 'plugins', name, 'index.tsx'));
    },
  };
}
