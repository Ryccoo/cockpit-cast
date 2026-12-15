// Announces the host on the LAN via mDNS / DNS-SD so client apps find it without an IP address.
//
// One announcement per network adapter, each sent out of that adapter and naming only that adapter's
// address. Left to itself, the mDNS library sends every answer out of the adapter Windows picks for
// multicast, and lists all of the PC's addresses: on a PC that also has a virtual adapter (WSL,
// Hyper-V, Docker, a VPN), the answers can go into the virtual network, where no device sees them,
// and devices that do get an answer may pick the virtual address. The adapters are checked again
// every RESCAN_MS, so a new address (cable plugged in, DHCP, VPN) is announced and a gone one dropped.

import os from 'node:os';
import { Bonjour } from 'bonjour-service';
import { MDNS_TYPE, PROTOCOL_VERSION } from './protocol.mjs';
import { makeLog } from './log.mjs';

const LEGACY_MDNS_TYPE = 'cockpit-link';
const RESCAN_MS = 30_000;

const log = makeLog('discovery');

/// The IPv4 addresses to announce on: one per adapter that has a real address (not loopback, not
/// 169.254.x.x, which Windows gives adapters with no network).
export function lanAddresses(interfaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const a of addrs || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.')) {
        out.push({ name, address: a.address });
        break; // one membership per adapter
      }
    }
  }
  return out;
}

/// Make [service] name only [address] (the library lists every address of the PC).
export function onlyAddress(service, address) {
  const all = service.records.bind(service);
  service.records = () => [...all().filter((r) => r.type !== 'A' && r.type !== 'AAAA'), service.RecordA(service, address)];
  return service;
}

/// Starts announcing. [deps] replaces the network for tests: interfaces() as os.networkInterfaces,
/// Bonjour (the mDNS library), rescanMs, name.
export function advertise(port, deps = {}) {
  const interfaces = deps.interfaces ?? (() => os.networkInterfaces());
  const BonjourImpl = deps.Bonjour ?? Bonjour;
  const rescanMs = deps.rescanMs ?? RESCAN_MS;
  const name = deps.name ?? `CockpitCast on ${os.hostname()}`;
  const txt = { protocol: String(PROTOCOL_VERSION), name: os.hostname() };
  const active = new Map(); // address -> { bonjour, adapter }

  const start = ({ name: adapter, address }) => {
    let bonjour;
    try {
      // interface: join the group and send on this adapter only. bind: all addresses, so it also gets
      // the queries (binding to the adapter's address does not receive multicast on Linux).
      bonjour = new BonjourImpl({ interface: address, bind: '0.0.0.0' }, (err) => log.warn(`mDNS error on ${adapter} (${address}): ${err?.message ?? err}`));
    } catch (err) {
      log.warn(`mDNS: cannot announce on ${adapter} (${address}): ${err.message}`);
      return;
    }
    const service = onlyAddress(bonjour.publish({ name, type: MDNS_TYPE, port, txt }), address);
    service.on('up', () => log.info(`advertised "${name}" as _${MDNS_TYPE}._tcp on ${adapter} (${address}), port ${port}`));
    service.on('error', (err) => log.warn(`mDNS error on ${adapter} (${address}): ${err.message}`));
    // Clients up to 0.1.1, from before the project was renamed, look for the old service name.
    const legacy = onlyAddress(bonjour.publish({ name, type: LEGACY_MDNS_TYPE, port, txt }), address);
    legacy.on('error', (err) => log.warn(`mDNS error (${LEGACY_MDNS_TYPE}) on ${adapter}: ${err.message}`));
    active.set(address, { bonjour, adapter });
  };

  const stop = (address) => {
    const a = active.get(address);
    if (!a) return Promise.resolve();
    active.delete(address);
    return new Promise((resolve) => {
      try {
        a.bonjour.unpublishAll(() => {
          a.bonjour.destroy();
          resolve();
        });
      } catch {
        resolve();
      }
    });
  };

  const scan = () => {
    let now;
    try {
      now = lanAddresses(interfaces());
    } catch (err) {
      log.warn(`mDNS: cannot list network adapters: ${err.message}`);
      return;
    }
    const wanted = new Set(now.map((a) => a.address));
    for (const [address, a] of active) {
      if (!wanted.has(address)) {
        log.info(`network adapter ${a.adapter} (${address}) is gone: no longer announced there`);
        stop(address);
      }
    }
    for (const a of now) if (!active.has(a.address)) start(a);
    const none = now.length === 0;
    if (none && !noNetwork) log.warn('mDNS: no network adapter with an address; devices cannot find the host by name');
    noNetwork = none;
  };
  let noNetwork = false; // logged once, until an adapter has an address again

  scan();
  const timer = setInterval(scan, rescanMs);
  timer.unref?.();
  return {
    /// The addresses announced on now (tests).
    addresses: () => [...active.keys()],
    rescan: scan,
    close: async () => {
      clearInterval(timer);
      await Promise.all([...active.keys()].map(stop));
    },
  };
}
