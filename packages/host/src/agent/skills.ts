// Agent skills: one per native module in the Studio build (./skills/<module>/SKILL.md), plus skills of the
// host's own (./skills/frontend-design) that ship in every project. The host copies
// the skills for the project's nativeManifest into the folder the agent reads skills from
// (backend.skillsDir: .opencode/skills for OpenCode, .claude/skills for Claude Code). AGENTS.md only
// gets a short list that points to them, so a module's full API is in context only when the agent
// loads its skill. The person's own global skills are not given to the agent (see opencode.ts).
//
// The folder is the host's: skills it doesn't ship are removed. It's kept out of git through
// .git/info/exclude (not .gitignore, which a rollback could bring back without the line).
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = fileURLToPath(new URL('./skills/', import.meta.url));
export const DEFAULT_SKILLS_DIR = '.claude/skills';

export interface Skill {
  /** The skill's name: the native module's npm name. */
  name: string;
  version: string;
  /** What it's for, from the skill's heading: "Camera", "Barcode and QR scanning". */
  title: string;
  description: string;
}

/** Skills shipped in every project, not tied to a native module (no version: they're the host's own). */
const ALWAYS = ['frontend-design'];

/** One skill's name, title and description, from its SKILL.md frontmatter and heading. */
function skillIn(name: string, version: string): Skill {
  const text = readFileSync(join(SOURCE, name, 'SKILL.md'), 'utf8');
  const description = text.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? '';
  const title = text.match(/^# (.+)$/m)?.[1]?.replace(/\s*\(.*\)\s*$/, '').trim() ?? name;
  return { name, version, title, description };
}

/** The skills the host has for these native modules (modules without a skill are left out), plus its own always-shipped ones. */
export function skillsFor(nativeManifest: Record<string, string>): Skill[] {
  return [
    ...ALWAYS.map((name) => skillIn(name, '')),
    ...Object.entries(nativeManifest).flatMap(([name, version]) => {
      const file = join(SOURCE, name, 'SKILL.md');
      if (!existsSync(file)) return [];
      return [skillIn(name, version)];
    }),
  ];
}

/** Put exactly these skills in the project. */
export function writeSkills(dir: string, skills: Skill[], skillsDir = DEFAULT_SKILLS_DIR) {
  const target = join(dir, skillsDir);
  const top = skillsDir.split(/[\\/]/)[0] + '/';
  mkdirSync(target, { recursive: true });
  const keep = new Set(skills.map((s) => s.name));
  for (const old of readdirSync(target)) if (!keep.has(old)) rmSync(join(target, old), { recursive: true, force: true });
  for (const s of skills) {
    rmSync(join(target, s.name), { recursive: true, force: true });
    cpSync(join(SOURCE, s.name), join(target, s.name), { recursive: true });
  }
  excludeFromGit(dir, top);
}

/** Keep a path of ours out of the project's git (and so out of checkpoints and rollbacks). */
export function excludeFromGit(dir: string, path: string) {
  const exclude = join(dir, '.git', 'info', 'exclude');
  if (!existsSync(join(dir, '.git')) || (existsSync(exclude) && readFileSync(exclude, 'utf8').split('\n').includes(path))) return;
  mkdirSync(join(dir, '.git', 'info'), { recursive: true });
  appendFileSync(exclude, `\n${path}\n`);
}

/** The "Native modules" part of AGENTS.md: what's in the build, and which skill to load first. */
export function nativeModulesSection(skills: Skill[]) {
  const modules = skills.filter((s) => s.version);
  if (!modules.length) return 'This Studio build has no native modules: plugins can only import the packages above.';
  return [
    'This Studio build has these native modules. Before you import one, **load its skill** (same name as',
    'the package): it has the API of exactly this version, and examples online are often for another one.',
    '',
    ...modules.map((s) => `- ${s.title}: \`${s.name}\` ${s.version}`),
  ].join('\n');
}
