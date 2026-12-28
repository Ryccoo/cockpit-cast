// What a display app and the host say to each other for components: the formulas it needs, their values, controls
// held down, and pictures. The host here is a small one of the test's own.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:cockpitcast/host_connection.dart';
import 'package:flutter_test/flutter_test.dart';

class FakeHost {
  FakeHost._(this._server) {
    _server.listen((r) async {
      if (!WebSocketTransformer.isUpgradeRequest(r)) {
        asked.add(r.uri.path);
        r.response.statusCode = HttpStatus.notFound;
        return r.response.close();
      }
      socket = await WebSocketTransformer.upgrade(r);
      socket!.listen((m) => _got.add((jsonDecode(m as String) as Map).cast<String, dynamic>()));
    });
  }
  static Future<FakeHost> start() async => FakeHost._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0));

  final HttpServer _server;
  final _got = StreamController<Map<String, dynamic>>();
  late final _next = StreamIterator(_got.stream);
  final List<String> asked = [];
  WebSocket? socket;
  int get port => _server.port;

  /// The next message the app sends, but its hello.
  Future<Map<String, dynamic>> next() async {
    do {
      await _next.moveNext().timeout(const Duration(seconds: 5));
    } while (_next.current['type'] == 'hello');
    return _next.current;
  }

  void send(Map<String, dynamic> m) => socket!.add(jsonEncode(m));
  Future<void> stop() async {
    await socket?.close();
    await _server.close(force: true);
  }
}

Future<void> until(bool Function() ok) async {
  for (var i = 0; i < 500 && !ok(); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
  expect(ok(), isTrue);
}

void main() {
  late FakeHost host;
  late HostConnection c;
  setUp(() async {
    host = await FakeHost.start();
    c = HostConnection(host: '127.0.0.1', port: host.port, clientName: 'test')..start();
    await until(() => c.state == LinkState.connected && host.socket != null);
  });
  tearDown(() async {
    c.dispose();
    await host.stop();
  });

  test('asks for the formulas in a fixed order, and only when they change', () async {
    c.wantData(true);
    c.wantData(true, ['b', 'a', 'b']);
    c.wantData(true, ['a', 'b']);
    c.wantData(true);
    c.wantData(false, ['a']);
    c.wantData(false);
    c.press(['END']);
    expect(await host.next(), {'type': 'subscribeData', 'maxHz': 60});
    expect(await host.next(), {'type': 'subscribeData', 'maxHz': 60, 'vars': ['a', 'b']});
    expect(await host.next(), {'type': 'subscribeData', 'maxHz': 60}, reason: 'none any more');
    expect((await host.next())['type'], 'unsubscribeData');
    expect(await host.next(), {'type': 'press', 'event': 'END'});
  });

  test('says which screen it shows, for its page buttons, and nothing for a layout of its own choice', () async {
    c.setShows('screen 1: Six-pack', screen: '1');
    c.setShows('screen 1: Six-pack', screen: '1');
    c.setShows('screen 1: Six-pack', screen: '2');
    c.setShows('layout Six-pack');
    expect(await host.next(), {'type': 'shows', 'shows': 'screen 1: Six-pack', 'screen': '1'});
    expect(await host.next(), {'type': 'shows', 'shows': 'screen 1: Six-pack', 'screen': '2'}, reason: 'said once');
    expect(await host.next(), {'type': 'shows', 'shows': 'layout Six-pack'});
  });

  test('the events of one touch go in one message: it counts as one press', () async {
    c.press(['A', 'B:X:1']);
    expect(await host.next(), {'type': 'press', 'events': ['A', 'B:X:1']});
  });

  test('after a lost connection it asks again, and what was held counts as let go', () async {
    c.wantData(true, ['a']);
    await host.next();
    c.hold('h', ['DOWN'], ['UP']);
    expect(await host.next(), {'type': 'hold', 'id': 'h', 'down': ['DOWN'], 'up': ['UP']});
    expect(c.drops, 0);
    await host.socket!.close();
    await until(() => c.state != LinkState.connected);
    expect(c.drops, 1);
    c.release('h'); // no one to tell: the host has let go by itself
    expect(await host.next(), {'type': 'subscribeData', 'maxHz': 60, 'vars': ['a']});
    await until(() => c.state == LinkState.connected);
    expect(c.drops, 1);
    c.release('h');
    expect(await host.next(), {'type': 'release', 'id': 'h'});
  });

  test('values by their formula, also when the list changes and from a host that knows no formulas', () async {
    final v = c.gaugeValues;
    host.send({'type': 'dataVars', 'vars': ['ias', 'a']});
    host.send({'type': 'data', 't': 0, 'v': [90, 1.5]});
    await until(() => v.raw('a') == 1.5);
    host.send({'type': 'dataVars', 'vars': ['ias', 'b', 'a']});
    host.send({'type': 'dataErrors', 'errors': {'b': 'not known'}});
    await until(() => v.knows('b'));
    expect([v.raw('ias'), v.raw('a'), v.raw('b')], [90, 1.5, 0]);
    host.send({'type': 'dataVars', 'vars': ['ias']});
    host.send({'type': 'data', 't': 0, 'v': [95]});
    await until(() => v.raw('ias') == 95);
    expect(v.raw('a'), 0);
  });

  test('asks the host for a picture by its name', () async {
    expect(c.pictures.get('ab.png'), isNull);
    await until(() => host.asked.isNotEmpty);
    expect(host.asked, ['/asset/ab.png']);
  });
}
