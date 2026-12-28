// shapeshift export: a project at one checkpoint -> a normal React Native project (@shapeshift/export).
// The app's identity is kept in the project's shapeshift.json ("app"), so the
// next export asks for nothing.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkIdentity, exportProject, type AppIdentity } from '@shapeshift/export';
import { createEngine } from '@shapeshift/engine';
import { reactNative } from '@shapeshift/target-react-native';
import type { ProjectConfig } from './host.ts';
import { openProjects } from './projects.ts';

const HELP = `Usage: shapeshift export [options]

  Makes a normal React Native project of an app: its plugins at a checkpoint (by default the
  versions the phone runs), the app shell without the Studio, and only the native modules the
  plugins use. The result is a new git repo. Guide: https://getshapeshift.app/guides/export/

  --project <p>        a project's number, id or name (shapeshift's list), or its folder
                       default: the active project
  --out <dir>          a new or empty folder                     default ./<name>-export
  --checkpoint <c>     the commit to export                      default the latest
  --name <text>        the app's display name                    default the project's name
  --bundle-id <id>     iOS bundle id, also the Android application id unless --android-id
                       (required the first time; it can't change after the first store upload)
  --android-id <id>    Android application id
  --version <x.y>      the version users see                     default 1.0
  --build <n>          the build number                          default 1
  --team <id>          your Apple team id (optional; otherwise pick it in Xcode)
  --home <dir>         shapeshift's folder                       default ~/.shapeshift

  --name, --bundle-id, --android-id, --version, --build and --team are saved to the project's
  shapeshift.json, so the next export reuses them.
`;

/** The Shapeshift repo this host runs from: apps/studio and packages/runtime are copied from it. */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export async function exportCommand(args: string[]) {
  const { values: opt } = parseArgs({
    args,
    options: {
      project: { type: 'string' },
      out: { type: 'string' },
      checkpoint: { type: 'string' },
      name: { type: 'string' },
      'bundle-id': { type: 'string' },
      'android-id': { type: 'string' },
      version: { type: 'string' },
      build: { type: 'string' },
      team: { type: 'string' },
      home: { type: 'string', default: join(homedir(), '.shapeshift') },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (opt.help) return console.log(HELP);
  const fail = (msg: string): never => {
    console.error(`shapeshift export: ${msg}`);
    process.exit(1);
  };

  try {
    const { dir, name } = findProject(opt.home, opt.project);
    const configFile = join(dir, 'shapeshift.json');
    const config = JSON.parse(readFileSync(configFile, 'utf8')) as ProjectConfig;
    const given: Partial<AppIdentity> = {
      ...(opt.name ? { name: opt.name } : {}),
      ...(opt['bundle-id'] ? { bundleId: opt['bundle-id'] } : {}),
      ...(opt['android-id'] ? { androidId: opt['android-id'] } : {}),
      ...(opt.version ? { version: opt.version } : {}),
      ...(opt.build ? { build: Number(opt.build) } : {}),
      ...(opt.team ? { team: opt.team } : {}),
    };
    const saved = { ...config.app, ...given };
    const app: AppIdentity = { name: name, version: '1.0', build: 1, bundleId: '', ...saved };
    if (!app.bundleId) fail('the app needs a bundle id: pass --bundle-id, e.g. --bundle-id com.yourname.' + app.name.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (!Number.isInteger(app.build) || app.build < 1) fail(`--build must be a whole number from 1, not "${opt.build}"`);
    checkIdentity(app); // before it is saved
    if (Object.keys(given).length) {
      writeFileSync(configFile, JSON.stringify({ ...config, app: saved }, null, 2) + '\n');
      console.log(`saved the app's identity to ${configFile}`);
    }

    const out = resolve(opt.out ?? `${app.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'}-export`);
    const engine = createEngine({ target: reactNative });
    const result = await exportProject({
      project: dir,
      ...(opt.checkpoint ? { checkpoint: opt.checkpoint } : {}),
      out,
      app,
      repo: REPO,
      imports: async (entry) => {
        const { imports, files } = await engine.compile(entry, { nativeManifest: config.nativeManifest ?? {} });
        return { ...imports, files };
      },
    });
    console.log(`exported ${app.name} at ${result.checkpoint.slice(0, 8)} to ${result.out}`);
    console.log(`  plugins: ${result.plugins.map((p) => p.name).join(', ')}`);
    console.log(`  native modules: ${result.native.join(', ')}`);
    if (result.bundled.length) console.log(`  npm packages the plugins use: ${result.bundled.join(', ')}`);
    for (const w of result.warnings) console.log(`  note: ${w}`);
    console.log(`\nNext: cd ${result.out} && pnpm install, then see its README.md.`);
  } catch (e) {
    const problems = (e as { problems?: { message: string }[] }).problems;
    fail(problems ? problems.map((p) => p.message).join('\n') : (e as Error).message);
  }
}

/** A folder with shapeshift.json, or a project in shapeshift's list (the active one by default). */
function findProject(home: string, ref: string | undefined): { dir: string; name: string } {
  if (ref && existsSync(join(resolve(ref), 'shapeshift.json'))) {
    const dir = resolve(ref);
    const config = JSON.parse(readFileSync(join(dir, 'shapeshift.json'), 'utf8')) as ProjectConfig;
    return { dir, name: config.name ?? basename(dir) };
  }
  const projects = openProjects(home);
  if (!projects.list().length) throw new Error(`no projects in ${home}; pass --project <folder>`);
  const p = ref ? projects.find(ref) : projects.active();
  if (!p) throw new Error('no active project; pass --project');
  return { dir: p.dir, name: p.name };
}
