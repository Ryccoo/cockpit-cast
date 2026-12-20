// screens.mjs webBase: the address a web browser on the network opens (shown under each screen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webBase } from '../src/screens.mjs';

test('the home network address, not a virtual adapter listed first', () => {
  const addrs = [{ name: 'vEthernet (WSL)', address: '172.20.176.1' }, { name: 'Ethernet', address: '192.168.1.54' }];
  assert.equal(webBase(8800, addrs), 'http://192.168.1.54:8800');
});

test('a 10.x office network is still taken over a virtual adapter', () => {
  const addrs = [{ name: 'vEthernet (Default Switch)', address: '192.168.80.1' }, { name: 'Ethernet 2', address: '10.0.4.17' }];
  assert.equal(webBase(8800, addrs), 'http://10.0.4.17:8800');
});

test('no network address: the PC name', () => {
  assert.match(webBase(8811, []), /^http:\/\/[^:]+:8811$/);
});
