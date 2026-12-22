// This computer's address on the local network, for `shapeshift --lan`: the phone uses it to reach the host.
import { createSocket } from 'node:dgram';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

type Interfaces = NodeJS.Dict<Pick<NetworkInterfaceInfo, 'address' | 'family' | 'internal'>[]>;

/** Containers, virtual machines and VPNs: private addresses a phone on the Wi-Fi can't reach. */
const VIRTUAL = /^(docker|br-|bridge|veth|virbr|vmnet|vmenet|vboxnet|cni|flannel|podman|lxc|lxd|utun|tun|tap|wg|ppp|tailscale|zt|awdl|llw)/i;
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** The address to give the phone. `route` is the one outgoing traffic uses; it wins when it is a LAN address. */
export function pickLanIp(interfaces: Interfaces, route?: string): string | undefined {
  const lan = Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, addresses]) => addresses ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && PRIVATE.test(a.address))
    .map((a) => a.address);
  return route && lan.includes(route) ? route : lan[0];
}

/** The local address of the default route. Connecting a UDP socket only looks up the route: nothing is sent. */
function routeAddress(): Promise<string | undefined> {
  return new Promise((done) => {
    const socket = createSocket('udp4');
    const finish = (address?: string) => {
      socket.close();
      done(address);
    };
    socket.once('error', () => finish()); // offline: no route
    socket.connect(53, '1.1.1.1', () => finish(socket.address().address));
  });
}

export const findLanIp = async () => pickLanIp(networkInterfaces(), await routeAddress());

/**
 * The address to type on the phone: the device link's URL without ws://, which phones mangle when
 * copying. The Studio adds it back, with port 8787 if there is none (platform/address.ts), so a
 * URL on another default port, or a wss:// one, is shown in full.
 */
export function phoneAddress(url: string): string {
  return /^ws:\/\/[^/]*:\d+(\/|$)/i.test(url) ? url.slice('ws://'.length) : url;
}
