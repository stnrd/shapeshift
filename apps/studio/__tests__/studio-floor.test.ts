// The floor the phone draws with before (and without) a computer: the Studio's own plugin, compiled
// by the host's compiler into src/studio-floor.generated.ts. studio/build.mjs is the one writer;
// this makes sure the checked-in file is what the seed compiles to.
import { execFileSync } from 'child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STUDIO_FLOOR } from '../src/studio-floor.generated';

const app = join(__dirname, '..');

it('is up to date with the seed (pnpm studio:build)', () => {
  // --check writes nothing: it only says whether the file matches what compiling the seed gives.
  expect(() => execFileSync(process.execPath, [join(app, 'studio', 'build.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
}, 180_000);

it("is the Studio's own plugin, not one of its screens", () => {
  const file = readFileSync(join(app, 'src', 'studio-floor.generated.ts'), 'utf8');
  expect(file).toContain('Do not edit.');
  expect(file).toContain(`hash: '${STUDIO_FLOOR.hash}'`);
  expect(STUDIO_FLOOR.hash).toMatch(/^[0-9a-f]{16}$/);
  // The seed's entry registers the chrome (the overlay over the user's app) and the empty home.
  expect(STUDIO_FLOOR.code).toContain('plugins/@studio/index.tsx');
  expect(STUDIO_FLOOR.code).toContain('name: "@studio"');
  expect(STUDIO_FLOOR.code.length).toBeGreaterThan(100_000);
});
