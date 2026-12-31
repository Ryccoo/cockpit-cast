// Finds CockpitCast hosts on the LAN via mDNS / DNS-SD (_cockpitcast._tcp).

import 'dart:io';

import 'package:multicast_dns/multicast_dns.dart';

import 'protocol.dart';

class FoundHost {
  FoundHost(this.name, this.address, this.port);
  final String name;
  final String address;
  final int port;

  @override
  bool operator ==(Object other) => other is FoundHost && other.address == address && other.port == port;

  @override
  int get hashCode => Object.hash(address, port);
}

/// One browse pass. Returns the hosts that answered within [timeout].
/// Throws if mDNS can't be used on this device (the UI then offers manual entry only).
Future<List<FoundHost>> discoverHosts({Duration timeout = const Duration(seconds: 3)}) async {
  final sockets = <RawDatagramSocket>[];
  final client = MDnsClient(rawDatagramSocketFactory: (dynamic host, int port, {bool reuseAddress = true, bool reusePort = false, int ttl = 1}) async {
    // reusePort is not supported on Windows (the default factory would throw there), but Linux and macOS
    // need it to share port 5353 with the system's own mDNS service (avahi, mDNSResponder).
    final socket = await RawDatagramSocket.bind(host, port, reuseAddress: true, reusePort: !Platform.isWindows, ttl: ttl);
    sockets.add(socket);
    return socket;
  });
  final found = <FoundHost>{};
  try {
    // Only adapters with a real address: disconnected ones (169.254.x.x, e.g. unplugged Wi-Fi or
    // Bluetooth on Windows) make joining the multicast group fail with "network location cannot be reached".
    await client.start(
      interfacesFactory: (type) async => (await NetworkInterface.list(type: InternetAddressType.IPv4)).where((i) => i.addresses.any((a) => !a.isLinkLocal && !a.isLoopback)),
    );
    final ptrs = client.lookup<PtrResourceRecord>(ResourceRecordQuery.serverPointer('$mdnsService.local'), timeout: timeout);
    await for (final ptr in ptrs) {
      final instance = ptr.domainName;
      final name = instance.split('.$mdnsService').first;
      await for (final srv in client.lookup<SrvResourceRecord>(ResourceRecordQuery.service(instance), timeout: const Duration(seconds: 1))) {
        await for (final a in client.lookup<IPAddressResourceRecord>(ResourceRecordQuery.addressIPv4(srv.target), timeout: const Duration(seconds: 1))) {
          found.add(FoundHost(name, a.address.address, srv.port));
        }
      }
    }
  } finally {
    client.stop();
    // (stop does nothing when start failed halfway, and the search is tried again every 3 seconds.)
    for (final s in sockets) {
      s.close();
    }
  }
  final own = [
    for (final i in await NetworkInterface.list(type: InternetAddressType.IPv4))
      for (final a in i.addresses)
        if (!a.isLoopback && !a.isLinkLocal) a.address,
  ];
  return preferLocal(found.toList(), own);
}

/// Hosts by name; for each host, the address that looks most like one of this device's own first (the
/// same network, rather than e.g. a virtual adapter's address on the host PC that this device cannot
/// reach). Hosts up to 0.3.2 list every address of the PC, and the app connects to the first.
///
/// "Looks most like" is a guess: the number of leading parts (octets) the addresses share, because the
/// app cannot see its networks' masks. Ties keep the order they came in.
List<FoundHost> preferLocal(List<FoundHost> hosts, List<String> ownAddresses) {
  int closeness(String address) {
    final a = address.split('.');
    var best = 0;
    for (final own in ownAddresses) {
      final o = own.split('.');
      var n = 0;
      while (n < a.length && n < o.length && a[n] == o[n]) {
        n++;
      }
      if (n > best) best = n;
    }
    return best;
  }

  // Sorted with the original position as the last tiebreak: Dart's sort is not stable.
  final indexed = [for (var i = 0; i < hosts.length; i++) (i, hosts[i])];
  indexed.sort((x, y) {
    final (i, a) = x;
    final (j, b) = y;
    final byName = a.name.compareTo(b.name);
    if (byName != 0) return byName;
    final byNetwork = closeness(b.address).compareTo(closeness(a.address));
    return byNetwork != 0 ? byNetwork : i.compareTo(j);
  });
  return [for (final (_, h) in indexed) h];
}
