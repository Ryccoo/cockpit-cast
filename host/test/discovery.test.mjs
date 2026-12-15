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

class FakeBonjour {
  static made = [];
  constructor(opts) {
    this.opts = opts;
    this.services = [];
    this.destroyed = false;
    FakeBonjour.made.push(this);
  }
  publish(opts) {
    const s = new EventEmitter();
    Object.assign(s, { opts, records: () => [], RecordA: (_s, ip) => ({ type: 'A', data: ip }) });
    this.services.push(s);
    return s;
  }
  unpublishAll(cb) {
    cb();
  }
  destroy() {
    this.destroyed = true;
  }
}

test('only adapters with a real IPv4 address are announced on', () => {
  assert.deepEqual(lanAddresses(pc), [
    { name: 'Ethernet', address: '192.168.1.54' },
    { name: 'vEthernet (WSL)', address: '172.20.176.1' },
  ]);
  assert.deepEqual(lanAddresses({}), []);
});

test('one announcement per adapter, sent on that adapter', async () => {
  FakeBonjour.made = [];
  const a = advertise(8800, { interfaces: () => pc, Bonjour: FakeBonjour, rescanMs: 1e9 });
  assert.deepEqual(a.addresses().sort(), ['172.20.176.1', '192.168.1.54']);
  assert.deepEqual(FakeBonjour.made.map((b) => b.opts.interface).sort(), ['172.20.176.1', '192.168.1.54']);
  for (const b of FakeBonjour.made) {
    assert.equal(b.opts.bind, '0.0.0.0'); // receives queries on Linux too
    assert.deepEqual(b.services.map((s) => s.opts.type).sort(), ['cockpit-link', 'cockpitcast']);
    for (const s of b.services) assert.deepEqual(s.records().filter((r) => r.type === 'A').map((r) => r.data), [b.opts.interface]);
  }
  await a.close();
  assert.ok(FakeBonjour.made.every((b) => b.destroyed));
});

test('adapters that appear or go away are picked up on the next scan', async () => {
  FakeBonjour.made = [];
  let now = { Ethernet: [nic('192.168.1.54')] };
  const a = advertise(8800, { interfaces: () => now, Bonjour: FakeBonjour, rescanMs: 1e9 });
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
  const s = onlyAddress(new Service({ name: 'CockpitCast on test', type: 'cockpitcast', port: 8800, host: 'test.local' }), '192.168.1.54');
  const rs = s.records();
  assert.deepEqual(rs.filter((r) => r.type === 'A').map((r) => r.data), ['192.168.1.54']);
  assert.equal(rs.filter((r) => r.type === 'AAAA').length, 0);
  assert.ok(rs.some((r) => r.type === 'SRV' && r.data.port === 8800));
  assert.ok(rs.some((r) => r.type === 'PTR'));
});
