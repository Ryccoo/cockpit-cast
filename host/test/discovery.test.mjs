// mDNS announcement: one per network adapter, each naming only that adapter's address, kept up to date
// as adapters come and go. A fake mDNS library and fake adapters; nothing goes on the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Service } from 'bonjour-service';
import { advertise, lanAddresses, onlyAddress } from '../src/discovery.mjs';

const nic = (address, extra = {}) => ({ address, family: 'IPv4', internal: false, mac: '02:00:00:00:00:01', netmask: '255.255.255.0', ...extra });

// A PC with Ethernet, the WSL virtual adapter, loopback and a Wi-Fi adapter with no network.
const pc = {
  Ethernet: [{ address: 'fe80::1', family: 'IPv6', internal: false }, nic('192.168.1.54')],
  'vEthernet (WSL)': [nic('172.20.176.1')],
  'Loopback Pseudo-Interface 1': [nic('127.0.0.1', { internal: true })],
  'Wi-Fi': [nic('169.254.10.20')],
};

// The mDNS library, faked. FakeBonjour.mode says how the adapter's socket behaves:
//   ok: joins the group, then announces when the name check passes;
//   joinFails: the group join keeps failing (warnings, never ready);
//   interfaceFails: joins, but cannot be set to send from the adapter (warning, then ready);
//   neverUp: ready, but the announcement never goes out.
class FakeBonjour {
  static made = [];
  static mode = 'ok';
  constructor(opts) {
    this.opts = opts;
    this.services = [];
    this.destroyed = false;
    this.server = { mdns: new EventEmitter() };
    // The library's own name check: it hears this host's announcement on another adapter, so it
    // always finds the name in use and withdraws the service.
    this.registry = { probe: (_mdns, _service, done) => setImmediate(() => done(true)) };
    const mode = FakeBonjour.mode;
    const mdns = this.server.mdns;
    setImmediate(() => {
      if (mode === 'joinFails') return mdns.emit('warning', new Error('addMembership EADDRNOTAVAIL'));
      if (mode === 'interfaceFails') mdns.emit('warning', new Error('setMulticastInterface EADDRNOTAVAIL'));
      mdns.emit('networkInterface');
    });
    FakeBonjour.made.push(this);
  }
  publish(opts) {
    const s = new EventEmitter();
    Object.assign(s, { opts, up: false, records: () => [], RecordA: (_s, ip) => ({ type: 'A', data: ip }) });
    this.services.push(s);
    if (FakeBonjour.mode !== 'neverUp') {
      this.registry.probe(this.server.mdns, s, (exists) => {
        if (exists) return; // withdrawn, silently, as the library does
        s.up = true;
        s.emit('up');
      });
    }
    return s;
  }
  unpublishAll(cb) {
    cb();
  }
  destroy() {
    this.destroyed = true;
  }
}

const settle = () => new Promise((r) => setTimeout(r, 5));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('only adapters with a real IPv4 address are announced on', () => {
  assert.deepEqual(lanAddresses(pc), [
    { name: 'Ethernet', address: '192.168.1.54' },
    { name: 'vEthernet (WSL)', address: '172.20.176.1' },
  ]);
  assert.deepEqual(lanAddresses({}), []);
});

test('VPN tunnels (all-zero MAC) are not announced on', () => {
  const withVpn = { ...pc, 'OpenVPN TAP': [nic('10.8.0.6', { mac: '00:00:00:00:00:00' })] };
  assert.deepEqual(lanAddresses(withVpn).map((a) => a.address), ['192.168.1.54', '172.20.176.1']);
});

test('scans again quickly while no adapter has an address, then at the normal pace', async () => {
  FakeBonjour.mode = 'ok';
  let now = {};
  let scans = 0;
  const interfaces = () => {
    scans++;
    return now;
  };
  const a = advertise(18801, { interfaces, Bonjour: FakeBonjour, rescanMs: 1e9, noNetworkRescanMs: 20 });
  await wait(70);
  assert.ok(scans >= 3, `scans while no network: ${scans}`);
  now = { Ethernet: [nic('192.168.1.54')] };
  await wait(40);
  assert.deepEqual(a.addresses(), ['192.168.1.54']);
  const after = scans;
  await wait(60);
  assert.equal(scans, after, 'back to the normal pace once an adapter has an address');
  await a.close();
});

test('one announcement per adapter, sent on that adapter', async () => {
  FakeBonjour.made = [];
  FakeBonjour.mode = 'ok';
  const a = advertise(18801, { interfaces: () => pc, Bonjour: FakeBonjour, rescanMs: 1e9 });
  await settle();
  assert.deepEqual(a.addresses().sort(), ['172.20.176.1', '192.168.1.54']);
  assert.deepEqual(FakeBonjour.made.map((b) => b.opts.interface).sort(), ['172.20.176.1', '192.168.1.54']);
  for (const b of FakeBonjour.made) {
    assert.equal(b.opts.bind, '0.0.0.0'); // receives queries on Linux too
    assert.deepEqual(b.services.map((s) => s.opts.type).sort(), ['cockpit-link', 'cockpitcast']);
    for (const s of b.services) {
      assert.deepEqual(s.records().filter((r) => r.type === 'A').map((r) => r.data), [b.opts.interface]);
      // Both adapters announce the same name: the name check must not withdraw one of them.
      assert.equal(s.up, true);
    }
  }
  await a.close();
  assert.ok(FakeBonjour.made.every((b) => b.destroyed));
});

test('adapters that appear or go away are picked up on the next scan', async () => {
  FakeBonjour.made = [];
  FakeBonjour.mode = 'ok';
  let now = { Ethernet: [nic('192.168.1.54')] };
  const a = advertise(18801, { interfaces: () => now, Bonjour: FakeBonjour, rescanMs: 1e9 });
  assert.deepEqual(a.addresses(), ['192.168.1.54']);

  now = {}; // cable unplugged
  a.rescan();
  assert.deepEqual(a.addresses(), []);
  assert.equal(FakeBonjour.made[0].destroyed, true);

  now = { Ethernet: [nic('192.168.1.77')] }; // back, with a new address from DHCP
  a.rescan();
  assert.deepEqual(a.addresses(), ['192.168.1.77']);
  assert.equal(FakeBonjour.made.length, 2);
  await a.close();
});

test('an announcement names only its own adapter address (the library would list all of them)', () => {
  const s = onlyAddress(new Service({ name: 'CockpitCast on test', type: 'cockpitcast', port: 18801, host: 'test.local' }), '192.168.1.54');
  const rs = s.records();
  assert.deepEqual(rs.filter((r) => r.type === 'A').map((r) => r.data), ['192.168.1.54']);
  assert.equal(rs.filter((r) => r.type === 'AAAA').length, 0);
  assert.ok(rs.some((r) => r.type === 'SRV' && r.data.port === 18801));
  assert.ok(rs.some((r) => r.type === 'PTR'));
});

// An adapter that cannot be announced on is dropped and tried again on the next scan.
async function failsThenRecovers(mode, readyMs = 1e9) {
  FakeBonjour.made = [];
  FakeBonjour.mode = mode;
  const a = advertise(18801, { interfaces: () => ({ Ethernet: [nic('192.168.1.54')] }), Bonjour: FakeBonjour, rescanMs: 1e9, readyMs });
  await settle();
  if (readyMs < 1e9) await wait(readyMs + 10);
  assert.deepEqual(a.addresses(), [], 'dropped');
  assert.equal(FakeBonjour.made[0].destroyed, true);
  FakeBonjour.mode = 'ok';
  a.rescan();
  await settle();
  assert.deepEqual(a.addresses(), ['192.168.1.54']);
  assert.ok(FakeBonjour.made[1].services.every((s) => s.up));
  await a.close();
  return FakeBonjour.made[0];
}

test('an adapter whose socket cannot send from it is not announced on (Windows would pick the adapter)', async () => {
  const failed = await failsThenRecovers('interfaceFails');
  assert.equal(failed.services.length, 0); // nothing went out
});

test('an adapter that never joins the mDNS group is given up until the next scan', async () => {
  const failed = await failsThenRecovers('joinFails', 20);
  assert.equal(failed.services.length, 0);
});

test('an announcement that never goes out is dropped and tried again', async () => {
  await failsThenRecovers('neverUp', 20);
});

test('a socket error (port 5353 taken) is logged and retried, not a crash', async () => {
  FakeBonjour.made = [];
  FakeBonjour.mode = 'ok';
  const a = advertise(18801, { interfaces: () => ({ Ethernet: [nic('192.168.1.54')] }), Bonjour: FakeBonjour, rescanMs: 1e9 });
  await settle();
  // An EventEmitter 'error' with no listener would throw, ending the host.
  FakeBonjour.made[0].server.mdns.emit('error', Object.assign(new Error('bind EADDRINUSE 0.0.0.0:5353'), { code: 'EADDRINUSE' }));
  assert.deepEqual(a.addresses(), []);
  a.rescan();
  await settle();
  assert.deepEqual(a.addresses(), ['192.168.1.54']);
  await a.close();
});
