// Picking the host's address on this device's own network when the host lists several.

import 'package:cockpitcast/discovery.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test("the host's address on this device's network comes first", () {
    // A host PC with a WSL virtual adapter: older hosts list that address too.
    final hosts = [
      FoundHost('CockpitCast on sim-pc', '172.20.176.1', 8800),
      FoundHost('CockpitCast on sim-pc', '192.168.1.54', 8800),
    ];
    expect(preferLocal(hosts, ['192.168.1.95']).first.address, '192.168.1.54');
    expect(preferLocal(hosts.reversed.toList(), ['192.168.1.95']).first.address, '192.168.1.54');
  });

  test('hosts stay sorted by name', () {
    final hosts = [FoundHost('b', '10.0.0.2', 8800), FoundHost('a', '192.168.1.54', 8800)];
    expect(preferLocal(hosts, ['10.0.0.9']).map((h) => h.name), ['a', 'b']);
  });

  test('without own addresses: sorted by name, and one host keeps the order of its addresses', () {
    final hosts = [
      FoundHost('b', '10.0.0.2', 8800),
      FoundHost('a', '172.20.176.1', 8800),
      FoundHost('a', '192.168.1.54', 8800),
      FoundHost('a', '10.0.0.5', 8800),
    ];
    expect(preferLocal(hosts, []).map((h) => '${h.name} ${h.address}'), [
      'a 172.20.176.1',
      'a 192.168.1.54',
      'a 10.0.0.5',
      'b 10.0.0.2',
    ]);
  });

  test('addresses equally close to this device keep their order', () {
    final hosts = [
      FoundHost('a', '192.168.5.1', 8800),
      FoundHost('a', '192.168.7.1', 8800),
      FoundHost('a', '10.0.0.1', 8800),
    ];
    expect(preferLocal(hosts, ['192.168.1.95']).map((h) => h.address), ['192.168.5.1', '192.168.7.1', '10.0.0.1']);
  });
}
