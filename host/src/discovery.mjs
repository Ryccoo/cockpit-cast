// Announces the host on the LAN via mDNS / DNS-SD so client apps find it without an IP address.
//
// One announcement per network adapter, each sent out of that adapter and naming only that adapter's
// address. Left to itself, the mDNS library sends every answer out of the adapter Windows picks for
// multicast, and lists all of the PC's addresses: on a PC that also has a virtual adapter (WSL,
// Hyper-V, Docker, a VPN), the answers can go into the virtual network, where no device sees them,
// and devices that do get an answer may pick the virtual address. The adapters are checked again
// every RESCAN_MS (every NO_NETWORK_RESCAN_MS while none has an address, e.g. the host started before
// the network at boot), so a new address (cable plugged in, DHCP) is announced and a gone one dropped.
// Adapters with an all-zero MAC address (VPN tunnels) are left out, as the mDNS library itself does:
// the host is not announced into a VPN.
//
// An adapter is only announced on once its socket has joined the mDNS group and is set to send from
// that adapter: otherwise the announcement would still go out of the adapter Windows picks. An adapter
// that fails (the join or the socket, or no announcement within READY_MS) is dropped, logged once, and
// tried again on the next scan.

import os from 'node:os';
import { Bonjour } from 'bonjour-service';
import { MDNS_TYPE, PROTOCOL_VERSION } from './protocol.mjs';
import { makeLog } from './log.mjs';

const LEGACY_MDNS_TYPE = 'cockpit-link';
const RESCAN_MS = 30_000;
const NO_NETWORK_RESCAN_MS = 5_000;
const READY_MS = 10_000;

const log = makeLog('discovery');

/// The IPv4 addresses to announce on: one per adapter that has a real address (not loopback, not
/// 169.254.x.x, which Windows gives adapters with no network), and not a VPN tunnel (all-zero MAC).
export function lanAddresses(interfaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const a of addrs || []) {
      if (a.mac === '00:00:00:00:00:00') continue; // a VPN tunnel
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
/// Bonjour (the mDNS library), rescanMs, noNetworkRescanMs, readyMs, name.
export function advertise(port, deps = {}) {
  const interfaces = deps.interfaces ?? (() => os.networkInterfaces());
  const BonjourImpl = deps.Bonjour ?? Bonjour;
  const rescanMs = deps.rescanMs ?? RESCAN_MS;
  const noNetworkRescanMs = deps.noNetworkRescanMs ?? NO_NETWORK_RESCAN_MS;
  const readyMs = deps.readyMs ?? READY_MS;
  const name = deps.name ?? `CockpitCast on ${os.hostname()}`;
  const txt = { protocol: String(PROTOCOL_VERSION), name: os.hostname() };
  const active = new Map(); // address -> { bonjour, adapter, up, timer }
  const warned = new Set(); // addresses whose problem is logged, until they are announced again

  // Logged once per adapter until it works, so a broken adapter does not fill the log every scan.
  const problem = (address, adapter, what) => {
    if (warned.has(address)) return;
    warned.add(address);
    log.warn(`mDNS on ${adapter} (${address}): ${what}; not announced there, trying again every ${Math.round(rescanMs / 1000)} s`);
  };

  const publishOn = (address, entry) => {
    const { bonjour, adapter } = entry;
    // No name check before announcing: the library would hear this host's own announcement of the same
    // name on another adapter and quietly withdraw this one. Every announcement of the name is this
    // host. (Replacing the check, not publishing with probe: false, because that announces at once,
    // before onlyAddress below takes effect; this one answers on the next turn.)
    bonjour.registry.probe = (_mdns, _service, done) => setImmediate(() => done(false));
    const service = onlyAddress(bonjour.publish({ name, type: MDNS_TYPE, port, txt }), address);
    service.on('up', () => {
      entry.up = true;
      clearTimeout(entry.timer);
      warned.delete(address);
      log.info(`advertised "${name}" as _${MDNS_TYPE}._tcp on ${adapter} (${address}), port ${port}`);
    });
    service.on('error', (err) => log.warn(`mDNS error on ${adapter} (${address}): ${err.message}`));
    // Clients up to 0.1.1, from before the project was renamed, look for the old service name.
    const legacy = onlyAddress(bonjour.publish({ name, type: LEGACY_MDNS_TYPE, port, txt }), address);
    legacy.on('error', (err) => log.warn(`mDNS error (${LEGACY_MDNS_TYPE}) on ${adapter}: ${err.message}`));
  };

  const start = ({ name: adapter, address }) => {
    let bonjour;
    try {
      // interface: join the group and send on this adapter only. bind: all addresses, so it also gets
      // the queries (binding to the adapter's address does not receive multicast on Linux). Errors
      // that come later (the socket) arrive as events, below.
      bonjour = new BonjourImpl({ interface: address, bind: '0.0.0.0' }, (err) => log.warn(`mDNS error on ${adapter} (${address}): ${err?.message ?? err}`));
    } catch (err) {
      problem(address, adapter, `cannot open mDNS: ${err.message}`);
      return;
    }
    const entry = { bonjour, adapter, up: false, timer: null };
    active.set(address, entry);
    const mdns = bonjour.server.mdns;
    const current = () => active.get(address) === entry;

    // The library reports a failed group join or a failed "send from this adapter" as a warning; the
    // second comes in the same turn just before 'networkInterface'.
    let lastWarning = null;
    let warningNow = false;
    mdns.on('warning', (err) => {
      lastWarning = err;
      warningNow = true;
      queueMicrotask(() => (warningNow = false));
    });
    // Port 5353 cannot be opened (another program holds it): without a listener this would end the host.
    mdns.on('error', (err) => {
      if (!current()) return;
      const held = err.code === 'EADDRINUSE' || err.code === 'EACCES';
      problem(
        address,
        adapter,
        held
          ? `another program holds UDP port 5353 (mDNS) for itself (${err.message}); close it, or type the host's address in the display app's Settings`
          : `socket error: ${err.message}`,
      );
      stop(address);
    });
    mdns.once('networkInterface', () => {
      if (!current()) return;
      if (warningNow) {
        problem(address, adapter, `cannot send from this adapter: ${lastWarning?.message}`);
        stop(address);
        return;
      }
      publishOn(address, entry);
    });
    // Not joined, or not announced, in time (e.g. the join keeps failing): give up until the next scan.
    entry.timer = setTimeout(() => {
      if (!current() || entry.up) return;
      problem(address, adapter, `no announcement within ${readyMs / 1000} s${lastWarning ? ` (${lastWarning.message})` : ''}`);
      stop(address);
    }, readyMs);
    entry.timer.unref?.();
  };

  const stop = (address) => {
    const a = active.get(address);
    if (!a) return Promise.resolve();
    active.delete(address);
    clearTimeout(a.timer);
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        try {
          a.bonjour.destroy();
        } catch {
          // the socket is already closed or never opened: nothing left to release
        }
        resolve();
      };
      setTimeout(finish, 2000).unref?.(); // the goodbye could not be sent (broken socket)
      try {
        a.bonjour.unpublishAll(finish);
      } catch {
        finish();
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
    for (const address of warned) if (!wanted.has(address)) warned.delete(address);
    for (const a of now) if (!active.has(a.address)) start(a);
    const none = now.length === 0;
    if (none && !noNetwork) log.warn('mDNS: no network adapter with an address; devices cannot find the host by name');
    noNetwork = none;
  };
  let noNetwork = false; // logged once, until an adapter has an address again

  // Next scan sooner while no adapter has an address, so a host started before the network is found
  // within seconds once it is up.
  let timer = null;
  let closed = false;
  const scanAndSchedule = () => {
    scan();
    if (closed) return;
    timer = setTimeout(scanAndSchedule, noNetwork ? noNetworkRescanMs : rescanMs);
    timer.unref?.();
  };
  scanAndSchedule();
  return {
    /// The addresses announced on now, or being set up (tests).
    addresses: () => [...active.keys()],
    rescan: scan,
    close: async () => {
      closed = true;
      clearTimeout(timer);
      await Promise.all([...active.keys()].map(stop));
    },
  };
}
