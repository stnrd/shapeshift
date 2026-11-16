// Images attached to a chat message: checked and saved by the host (never committed), passed to a
// backend that takes images, or named in the prompt for one that doesn't.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { promptInput } from '../src/agent/claude.ts';
import { saveAttachments, sniffImage } from '../src/attachments.ts';
import { createChat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { fakeBackend, makeWorkspace, removeWorkspaces, startPhone, waitFor } from './helpers.ts';

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text>${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

// The smallest valid PNG: 1x1, transparent.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]).toString('base64');

let host: Host | undefined;
let phone: ReturnType<typeof startPhone> | undefined;
afterEach(async () => {
  phone?.stop();
  await host?.close();
  removeWorkspaces();
});

async function connect(o: { images?: boolean } = {}) {
  const ws = makeWorkspace();
  const backend = fakeBackend([() => ws.write('home', screen('v1')), () => ws.write('home', screen('v2'))], o);
  host = await createHost({ dir: ws.dir });
  const chat = createChat({ host, backend, deviceWaitMs: 300 });
  chat.attach();
  phone = startPhone({ rn: { Text: 'Text' } });
  const p = host.pairing();
  phone.client.connect(p.url, p.token);
  await waitFor(() => phone!.client.status.state === 'connected');
  return { ws, host, chat, backend, phone };
}

const turnEnded = () => phone!.chat.some((e) => e.type === 'turn-end');

it('saves the image, passes it to a backend that takes images and echoes only its id', async () => {
  const { ws, backend } = await connect({ images: true });
  phone!.client.chat('make it look like this', [{ id: 'img-1', mime: 'image/png', data: PNG }]);
  await waitFor(turnEnded);

  const sent = backend.imagesSent[0]!;
  expect(sent).toHaveLength(1);
  expect(sent[0]!.mime).toBe('image/png');
  expect(readFileSync(sent[0]!.path).toString('base64')).toBe(PNG);
  const rel = sent[0]!.path.slice(ws.dir.length + 1);
  expect(rel).toMatch(/^\.shapeshift\/attachments\/[0-9a-f]{32}\.png$/);
  // The prompt names the file too, so it stays in the conversation.
  expect(backend.prompts[0]).toBe(`make it look like this\n\n[The user attached an image to this message: ${rel}]`);

  const user = phone!.chat.find((e) => e.type === 'user')!;
  expect(user.text).toBe('make it look like this');
  expect(user.images).toEqual([{ id: 'img-1' }]);
  expect(JSON.stringify(phone!.chat)).not.toContain(PNG);

  // Not part of the checkpoint.
  expect(execFileSync('git', ['ls-files'], { cwd: ws.dir, encoding: 'utf8' })).not.toContain('attachments');
});

it('names the files for a backend that cannot take images', async () => {
  const { ws, backend } = await connect();
  phone!.client.chat('like this', [{ id: 'a', mime: 'image/png', data: PNG }, { id: 'b', mime: 'image/jpeg', data: JPEG_START }]);
  await waitFor(turnEnded);
  expect(backend.imagesSent[0]).toBeUndefined();
  const files = backend.prompts[0]!.match(/\.shapeshift\/attachments\/\S+?\.(png|jpg)/g)!;
  expect(files).toHaveLength(2);
  for (const f of files) expect(existsSync(join(ws.dir, f))).toBe(true);
  expect(backend.prompts[0]).toContain('[The user attached 2 images to this message:');
  expect(backend.prompts[0]).toContain('Open each with your file-reading tool');
});

it('leaves out what is not an image, says so, and still runs the turn', async () => {
  const { backend } = await connect({ images: true });
  const notAnImage = Buffer.from('<script>alert(1)</script>').toString('base64');
  phone!.client.chat('make it blue', [
    { id: 'x', mime: 'image/png', data: notAnImage },
    { id: '../../etc', mime: 'image/png', data: PNG },
  ]);
  await waitFor(turnEnded);
  const errors = phone!.chat.filter((e) => e.type === 'error').map((e) => e.message);
  expect(errors).toEqual(['An attached file is not a JPEG, PNG or WebP image.', 'An attached image could not be read.']);
  expect(backend.prompts[0]).toBe('make it blue');
  expect(backend.imagesSent[0]).toBeUndefined();
  expect(phone!.chat.find((e) => e.type === 'user')!.images).toBeUndefined();
});

it('limits the number and size of images', () => {
  const ws = makeWorkspace();
  const five = Array.from({ length: 5 }, (_, i) => ({ id: `i${i}`, mime: 'image/png', data: PNG }));
  const r = saveAttachments(ws.dir, five);
  expect(r.saved).toHaveLength(4);
  expect(r.problems).toEqual(['Only the first 4 images were used.']);
  // The same picture is saved once.
  expect(new Set(r.saved.map((s) => s.path)).size).toBe(1);

  const big = saveAttachments(ws.dir, [{ id: 'big', mime: 'image/jpeg', data: 'A'.repeat(8 * 1024 * 1024) }]);
  expect(big.saved).toHaveLength(0);
  expect(big.problems[0]).toMatch(/too large/);
  expect(saveAttachments(ws.dir, 'nope').problems).toEqual(['The attached images could not be read.']);
});

it('tells the image type from the bytes', () => {
  expect(sniffImage(Buffer.from(PNG, 'base64'))?.mime).toBe('image/png');
  expect(sniffImage(Buffer.from(JPEG_START, 'base64'))?.mime).toBe('image/jpeg');
  expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))?.mime).toBe('image/webp');
  expect(sniffImage(Buffer.from('GIF89a'))).toBeNull();
});

it('gives Claude one user message with the images before the text', async () => {
  expect(promptInput('hi')).toBe('hi');
  const ws = makeWorkspace();
  const [img] = saveAttachments(ws.dir, [{ id: 'a', mime: 'image/png', data: PNG }]).saved;
  const input = promptInput('like this', [{ path: join(ws.dir, img!.path), mime: 'image/png' }]);
  const messages = [];
  for await (const m of input as AsyncIterable<unknown>) messages.push(m);
  expect(messages).toEqual([
    {
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
          { type: 'text', text: 'like this' },
        ],
      },
    },
  ]);
});
