#!/usr/bin/env node
// A stand-in for `pi --mode rpc`: sessions with user messages, prompt events, get_fork_messages and
// fork. Each prompt "replies" with the prompt text and edits plugins/home/index.tsx. Logs its argv
// to $FAKE_PI_LOG.
import { appendFileSync } from 'node:fs';

if (process.env.FAKE_PI_LOG) appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\n');
const sessions = new Map(); // file -> [{ entryId, text }]
let n = 0;
const fresh = () => {
  const file = `/sessions/s${++n}.jsonl`;
  sessions.set(file, []);
  return file;
};
let active = fresh();
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const reply = (cmd, data) => out({ id: cmd.id, type: 'response', command: cmd.type, success: true, ...(data !== undefined && { data }) });

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const cmd = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    handle(cmd);
  }
});

function handle(cmd) {
  switch (cmd.type) {
    case 'get_state':
      return reply(cmd, { sessionFile: active, isStreaming: false });
    case 'new_session':
      active = fresh();
      return reply(cmd, { cancelled: false });
    case 'switch_session':
      if (!sessions.has(cmd.sessionPath)) return out({ id: cmd.id, type: 'response', command: cmd.type, success: false, error: 'no such session' });
      active = cmd.sessionPath;
      return reply(cmd, { cancelled: false });
    case 'get_fork_messages':
      return reply(cmd, { messages: sessions.get(active) });
    case 'fork': {
      const msgs = sessions.get(active);
      const at = msgs.findIndex((m) => m.entryId === cmd.entryId);
      const file = fresh();
      sessions.set(file, msgs.slice(0, at));
      active = file;
      return reply(cmd, { text: msgs[at].text, cancelled: false });
    }
    case 'abort':
      return reply(cmd);
    case 'prompt': {
      const msgs = sessions.get(active);
      msgs.push({ entryId: `${active}#${msgs.length}`, text: cmd.message });
      reply(cmd);
      out({ type: 'agent_start' });
      out({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'edit', args: { path: (cmd.message.endsWith('absolute') ? process.cwd() + '/' : '') + 'plugins/home/index.tsx' } });
      out({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'edit', isError: false });
      out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'You said: ' } });
      out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: cmd.message } });
      const failed = cmd.message === 'fail';
      return out({ type: 'agent_end', messages: [{ role: 'assistant', stopReason: failed ? 'error' : 'stop', ...(failed && { errorMessage: 'model down' }) }] });
    }
    default:
      return out({ id: cmd.id, type: 'response', command: cmd.type, success: false, error: 'unknown command' });
  }
}
