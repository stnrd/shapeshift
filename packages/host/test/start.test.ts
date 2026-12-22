// What `shapeshift` works out by itself at each start: the LAN address (--lan) and the agent.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { binPaths, detectAgent } from '../src/agent/detect.ts';
import { phoneAddress, pickLanIp } from '../src/network.ts';

const ip = (address: string, internal = false) => [{ address, family: 'IPv4' as const, internal }];

describe('pickLanIp', () => {
  it('skips loopback, containers, VPNs and public addresses', () => {
    expect(pickLanIp({ lo0: ip('127.0.0.1', true), docker0: ip('172.17.0.1'), utun4: ip('10.8.0.2'), eth1: ip('203.0.113.5'), en0: ip('192.168.1.20') })).toBe('192.168.1.20');
    expect(pickLanIp({ lo0: ip('127.0.0.1', true), utun4: ip('100.101.102.103') })).toBeUndefined();
  });

  it('prefers the address outgoing traffic uses, unless that is a VPN', () => {
    const both = { en5: ip('10.0.0.7'), en0: ip('192.168.1.20'), utun4: ip('10.8.0.2') };
    expect(pickLanIp(both, '192.168.1.20')).toBe('192.168.1.20');
    expect(pickLanIp(both, '10.8.0.2')).toBe('10.0.0.7');
  });

  it('knows the whole 172.16/12 range, and only that', () => {
    expect(pickLanIp({ en0: ip('172.31.0.4') })).toBe('172.31.0.4');
    expect(pickLanIp({ en0: ip('172.32.0.4') })).toBeUndefined();
  });
});

describe('phoneAddress', () => {
  it('leaves out ws://, unless the phone needs it', () => {
    expect(phoneAddress('ws://192.168.1.5:8787')).toBe('192.168.1.5:8787');
    for (const url of ['ws://my.host', 'wss://my.host', 'wss://my.host:8443']) expect(phoneAddress(url)).toBe(url);
  });
});

describe('detectAgent', () => {
  let home: string;
  let bin: string;
  const install = (name: string) => writeFileSync(join(bin, name), '');
  const detect = () => detectAgent({ PATH: ['/nonexistent', bin].join(delimiter) }, home);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'shapeshift-detect-'));
    bin = join(home, 'bin');
    mkdirSync(bin);
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('takes the first one installed: OpenCode, Claude Code, Codex, pi, Vibe', () => {
    expect(detect()).toBeUndefined();
    for (const name of ['vibe', 'pi', 'codex', 'claude', 'opencode']) {
      install(name);
      expect(detect()).toBe(name);
    }
  });

  it('finds OpenCode in its own folder, also when that is not on PATH', () => {
    install('claude');
    mkdirSync(join(home, '.opencode/bin'), { recursive: true });
    writeFileSync(join(home, '.opencode/bin/opencode'), '');
    expect(detect()).toBe('opencode');
    expect(binPaths('opencode', { PATH: bin, OPENCODE_BIN: '/x/opencode' }, home)[0]).toBe('/x/opencode');
  });
});
