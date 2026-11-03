// Anonymous crash feedback, end to end: phone -> host -> chat bridge with a scripted agent ->
// feedback -> a real HTTP collector standing in for our service. The main check: nothing from the
// user's app (names, texts, prompts, paths, ids) is in what we receive.
// Ported from the spike's test/feedback.mjs.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createChat } from '../src/chat.ts';
import { createFeedback, errorTemplate, summarize, type Feedback, type FeedbackReport } from '../src/feedback.ts';
import { createHost, type Host } from '../src/host.ts';
import { fakeBackend, makeWorkspace, memoryStore, quietConsoleError, removeWorkspaces, sleep, startPhone, waitFor } from './helpers.ts';

describe('errorTemplate', () => {
  it.each([
    ["Cannot read property 'diagnosis' of undefined", 'Cannot read property <x> of undefined'],
    ['w.details is undefined', '<expr> is undefined'],
    ['at /Users/someone/app/plugins/clinic/index.tsx:12:4', 'at <path>'],
    ['expected 3 items, got 42', 'expected <n> items, got <n>'],
  ])('%s -> %s', (input, template) => {
    expect(errorTemplate(input)).toBe(template);
  });
});

// "Our service": collects POSTed batches.
const received: FeedbackReport[] = [];
let collectorDown = false;
const collector = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    if (collectorDown) return void res.writeHead(503).end();
    received.push(...JSON.parse(body).reports);
    res.writeHead(204).end();
  });
});

// A user's app full of things that must never leave the host.
const SECRETS = ['clinic', 'Jansen', 'diagnosis', 'Hypertension', 'patient', 'secret-clinic-app', 'Track my patients'];
const ws = makeWorkspace({ name: 'secret-clinic-app', fingerprint: { runtime: 'studio-0.1' } });
const plugin = (body: string) => `import { Text, View, Pressable } from 'react-native'
import { useData } from '@shapeshift/runtime'
${body}
export default { name: 'clinic', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;
const crashing = plugin(`function Home() {
  const [patient] = useData<any>('clinic.patient', { version: 1, initial: { name: 'Jansen' } })
  return <View><Text>{patient.name}: {patient.diagnosis.label}</Text></View>
}`);
const fixed = plugin(`function Home() {
  const [patient] = useData<any>('clinic.patient', { version: 1, initial: { name: 'Jansen' } })
  return <View><Text>{patient.name}: {patient.diagnosis?.label ?? 'Hypertension'}</Text></View>
}`);
const badImport = `import x from 'clinic-records-sdk'\n` + fixed.replace('Jansen', 'Jansen' + "' + x + '");
const write = (src: string) => () => ws.write('clinic', src);
// turn 1 crashes, its fix works; turn 2 imports a missing package and the "fix" still does
const backend = fakeBackend([write(crashing), write(fixed), write(badImport), write(badImport)]);

let host: Host;
let feedback: Feedback;
let chat: ReturnType<typeof createChat>;
let phone: ReturnType<typeof startPhone>;
let restore: () => void;

beforeAll(async () => {
  restore = quietConsoleError(/diagnosis|The above error|deprecated|not wrapped/);
  await new Promise<void>((r) => collector.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(collector.address() as AddressInfo).port}/v1/feedback`;
  host = await createHost({ dir: ws.dir });
  feedback = createFeedback({ mode: 'crashes', endpoint, context: { studio: 'studio-0.1' } });
  chat = createChat({ host, backend, feedback, maxFixes: 1, deviceWaitMs: 1200 });
  chat.attach();
  phone = startPhone({ deviceId: 'phone-of-dr-jansen', healthMs: 200, store: memoryStore() });
  const p = host.pairing();
  phone.client.connect(p.url, p.token);
  await waitFor(() => phone.client.status.state === 'connected');
});
afterAll(async () => {
  phone.stop();
  await host.close();
  collector.close();
  restore();
  removeWorkspaces();
});

describe('crash feedback through the chat bridge', () => {
  it('turn 1 crashes on the phone and is fixed in one round; turn 2 stays broken', async () => {
    const t1 = await chat.send('Track my patients and show their diagnosis');
    await sleep(300);
    expect(t1?.fixes).toBe(1);
    const t2 = await chat.send('Load the patient records from the clinic system');
    await sleep(300);
    expect(Object.keys(t2?.errors ?? {})).not.toHaveLength(0);
  });

  it('reports the phone crash as a template, with the APIs used and the fix outcome', () => {
    const crash = received.find((x) => x.source === 'device');
    expect(crash).toMatchObject({ kind: 'render', resolved: true, rounds: 1 });
    expect(crash!.template).toMatch(/undefined/);
    expect(crash!.template).not.toMatch(/diagnosis|label/);
    expect(crash!.apis).toEqual(expect.arrayContaining(['Text', 'shapeshift.useData']));
  });

  it('reports the compile error as unresolved', () => {
    expect(received.find((x) => x.source === 'compile')?.resolved).toBe(false);
  });

  it('adds backend, model and the instructions version, to measure prompt changes', () => {
    const crash = received.find((x) => x.source === 'device')!;
    expect(crash).toMatchObject({ backend: 'fake', model: 'test/scripted', studio: 'studio-0.1' });
    expect(crash.promptVersion).toMatch(/^[0-9a-f]{12}$/);
  });

  it('reports a crash outside an agent turn too (phase "use")', async () => {
    phone.rt.loader.emit({ type: 'render-error', name: 'clinic', hash: 'x', error: "Cannot read property 'diagnosis' of undefined" });
    await sleep(100);
    await feedback.flush();
    expect(received.some((x) => x.during === 'use')).toBe(true);
  });

  it('never sends names, texts, prompts, paths, package names or device ids', () => {
    const all = JSON.stringify(received).toLowerCase();
    const leaks = [...SECRETS, ws.dir, 'phone-of-dr-jansen', 'plugins/', 'clinic-records-sdk'].filter((s) => all.includes(s.toLowerCase()));
    expect(leaks).toEqual([]);
  });
});

describe('delivery', () => {
  it('keeps reports while the service is down and sends them later', async () => {
    collectorDown = true;
    feedback.record({ source: 'precheck', kind: 'raw-text', message: 'Text "x" is inside <RCTView>, not <Text>.' });
    expect(await feedback.flush()).toBe(0);
    collectorDown = false;
    expect(await feedback.flush()).toBe(1);
  });

  it('sends nothing when off', async () => {
    feedback.mode = 'off';
    const before = received.length;
    feedback.record({ source: 'device', kind: 'render', message: 'boom' });
    await feedback.flush();
    expect(received).toHaveLength(before);
  });
});

it('summarize ranks problems and suggests an AGENTS.md rule for known ones', () => {
  const summary = summarize([...received, ...received.filter((x) => x.source === 'device')]);
  expect(summary[0]!.count).toBeGreaterThanOrEqual(2);
  expect(summary.some((s) => s.suggestedRule && /Guard data/.test(s.suggestedRule))).toBe(true);
});
