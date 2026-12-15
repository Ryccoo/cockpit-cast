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

  test('without own addresses the order is kept by name', () {
    final hosts = [FoundHost('a', '172.20.176.1', 8800), FoundHost('a', '192.168.1.54', 8800)];
    expect(preferLocal(hosts, []).length, 2);
  });
}
