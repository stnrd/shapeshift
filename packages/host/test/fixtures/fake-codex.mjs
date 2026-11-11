#!/usr/bin/env node
// A stand-in for `codex exec --experimental-json [resume <id>]`: reads the prompt from stdin, logs
// argv + prompt to $FAKE_CODEX_LOG, and prints one turn's events (a message in two parts and a patch).
// A prompt ending in "fail" fails the turn; one ending in "hang" never finishes (to be interrupted).
import { appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args, input }) + '\n');
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  const resume = args.indexOf('resume');
  if (resume < 0) out({ type: 'thread.started', thread_id: 'thread-' + Math.random().toString(36).slice(2, 8) });
  out({ type: 'turn.started' });
  if (input.endsWith('hang')) return setTimeout(() => {}, 60_000);
  out({ type: 'item.started', item: { id: 'm1', type: 'agent_message', text: '' } });
  out({ type: 'item.updated', item: { id: 'm1', type: 'agent_message', text: 'Added a' } });
  out({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Added a list' } });
  out({ type: 'item.completed', item: { id: 'p1', type: 'file_change', status: 'completed', changes: [{ path: 'plugins/home/index.tsx', kind: 'update' }] } });
  out({ type: 'item.completed', item: { id: 'm2', type: 'agent_message', text: '- with one item' } });
  if (input.endsWith('fail')) return out({ type: 'turn.failed', error: { message: 'model down' } });
  out({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } });
});
