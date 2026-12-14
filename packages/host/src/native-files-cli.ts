// shapeshift native-files: write the generated native files (@shapeshift/export) into an app folder.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { nativeFiles, STUDIO_APP, STUDIO_EXPORT_APP, type AppIdentity, type NativeTarget } from '@shapeshift/export';

const HELP = `Usage: shapeshift native-files [options]

  Writes the native files that come from the native package table: Info.<target>.plist, the
  xcconfig, the Android flavor manifest, strings and properties (docs/export.md §4.5).

  --target <t>       studio or export                                default studio
  --out <dir>        the app folder (with ios/ and android/)         default .
  --app <file>       the app's identity as JSON: { name, bundleId, androidId?, version, build,
                     team?, languages?, usage? }
                                         default: the Studio's, or for --target export the
                                         export variant built from the Studio project
  --used <a,b,...>   export only: the native modules the plugins import
  --ios-target <n>   the Xcode target's folder under ios/            default ShapeshiftStudio
`;

export function nativeFilesCommand(args: string[]) {
  const { values: opt } = parseArgs({
    args,
    options: {
      target: { type: 'string', default: 'studio' },
      out: { type: 'string', default: '.' },
      app: { type: 'string' },
      used: { type: 'string', default: '' },
      'ios-target': { type: 'string', default: 'ShapeshiftStudio' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (opt.help) return console.log(HELP);
  if (opt.target !== 'studio' && opt.target !== 'export') {
    console.error(`shapeshift native-files: --target is studio or export, not "${opt.target}"`);
    process.exit(1);
  }
  const app = opt.app ? (JSON.parse(readFileSync(opt.app, 'utf8')) as AppIdentity) : opt.target === 'export' ? STUDIO_EXPORT_APP : STUDIO_APP;
  const used = opt.used.split(',').map((s) => s.trim()).filter(Boolean);
  try {
    const out = nativeFiles({ app, target: opt.target as NativeTarget, used, iosTarget: opt['ios-target'] });
    for (const [path, content] of Object.entries(out.files)) {
      const file = join(resolve(opt.out), path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
      console.log(`wrote ${path}`);
    }
    console.log(`native packages to keep in package.json: ${out.packages.join(', ')}`);
  } catch (e) {
    console.error(`shapeshift native-files: ${(e as Error).message}`);
    process.exit(1);
  }
}
