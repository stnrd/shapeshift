#!/usr/bin/env node
// A stand-in for `vibe -p`: reads the prompt from stdin, logs argv + prompt to $FAKE_VIBE_LOG,
// prints one turn's history entries as streaming JSON, and writes the export.json Vibe's
// --output-dir would. A prompt ending in "fail" fails the turn (exit 2); one ending in "hang"
// never finishes (to be interrupted with SIGTERM, exit 3).
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const outputDir = args[args.indexOf('--output-dir') + 1];
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  if (process.env.FAKE_VIBE_LOG) appendFileSync(process.env.FAKE_VIBE_LOG, JSON.stringify({ args, input }) + '\n');
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  const session = 'sess-' + Math.random().toString(36).slice(2, 8);

  if (input.endsWith('hang')) {
    process.on('SIGTERM', () => {
      writeExport(session, 'terminated');
      process.exit(3);
    });
    return setTimeout(() => {}, 60_000);
  }

  out({ type: 'reasoning', generationStatus: 'completed', text: 'thinking' });
  out({ type: 'effect', generationStatus: 'completed', detail: { toolName: 'edit_file', input: { path: 'plugins/home/index.tsx' } }, state: { status: 'completed' } });
  out({ type: 'message', generationStatus: 'completed', role: 'assistant', content: [{ type: 'text', text: 'Added a list' }] });
  out({ type: 'message', generationStatus: 'completed', role: 'assistant', content: [{ type: 'text', text: '- with one item' }] });

  if (input.endsWith('fail')) {
    writeExport(session, 'failed', { message: 'model down' });
    process.stderr.write('Error: model down\n');
    return process.exit(2);
  }
  writeExport(session, 'finished');
  process.exit(0);

  function writeExport(sessionId, outcome, error) {
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(join(outputDir, 'export.json'), JSON.stringify({ outcome, error, session_id: sessionId, usage: { input_tokens: 3, output_tokens: 5, total_tokens: 8 }, cost_usd: 0.02 }));
  }
});
