// Nothing to do, nothing done: what the app asks for, tells itself and draws while nothing changes; and a host that
// went away without a word.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:cockpitcast/bezel.dart';
import 'package:cockpitcast/components.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/host_connection.dart';
import 'package:cockpitcast/layout_view.dart';
import 'package:cockpitcast/protocol.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart' hide Image;
import 'package:flutter_test/flutter_test.dart';

import 'component_connection_test.dart' show FakeHost, until;

/// A video picture of a display, as the host sends it.
Uint8List videoFrame(String display) {
  final id = ascii.encode(display), b = ByteData(22 + id.length + 4), bytes = b.buffer.asUint8List();
  bytes.setAll(0, ascii.encode('CLV1'));
  b.setUint8(21, id.length);
  bytes.setAll(22, id);
  return bytes;
}

/// A JPEG picture of a display, as the host sends it (without the JPEG).
Uint8List jpegFrame(String display) {
  final id = ascii.encode(display), bytes = Uint8List(21 + id.length);
  bytes.setAll(0, ascii.encode('CLF1'));
  bytes[20] = id.length;
  bytes.setAll(21, id);
  return bytes;
}

/// Stands between the app and the host; [cut]: the network is gone, and nobody is told.
class Wire {
  Wire._(this._server, int port) {
    _server.listen((app) async {
      final host = await Socket.connect(InternetAddress.loopbackIPv4, port);
      _sockets.addAll([app, host]);
      app.listen((d) => cut ? null : host.add(d), onError: (_) {}, onDone: host.destroy);
      host.listen((d) => cut ? null : app.add(d), onError: (_) {}, onDone: app.destroy);
    });
  }
  static Future<Wire> to(int port) async => Wire._(await ServerSocket.bind(InternetAddress.loopbackIPv4, 0), port);
  final ServerSocket _server;
  final _sockets = <Socket>[];
  bool cut = false;
  int get port => _server.port;
  Future<void> stop() async {
    for (final s in _sockets) {
      s.destroy();
    }
    await _server.close();
  }
}

class _Counting implements Canvas {
  int calls = 0;
  @override
  dynamic noSuchMethod(Invocation i) => calls++;
}

/// Knows the airspeed that was drawn last, and how often one was.
class _Drawn extends GaugeValues {
  _Drawn(WidgetTester tester) : super(clock: () => tester.binding.clock.now().millisecondsSinceEpoch);
  double? ias;
  int times = 0;
  @override
  double get(String key, [double fallback = 0]) {
    final v = super.get(key, fallback);
    if (key == 'ias') {
      ias = v;
      times++;
    }
    return v;
  }
}

LayoutGauge item(String type, [Map<String, dynamic> options = const {}]) => LayoutGauge(id: type, type: type, x: 0, y: 0, w: 100, h: 100, options: options);

void main() {
  group('with a host', () {
    late FakeHost host;
    late Wire wire;
    late HostConnection c;
    setUp(() async {
      HostConnection.pingEvery = const Duration(milliseconds: 300);
      host = await FakeHost.start();
      wire = await Wire.to(host.port);
      c = HostConnection(host: '127.0.0.1', port: wire.port, clientName: 'test')..start();
      await until(() => c.state == LinkState.connected && host.socket != null);
    });
    tearDown(() async {
      c.dispose();
      await wire.stop();
      await host.stop();
      HostConnection.pingEvery = const Duration(seconds: 10);
    });

    test('while nothing changes, nothing is built again', () async {
      c.want(['pfd']);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      var told = 0;
      c.addListener(() => told++);
      c.feed('pfd').addListener(() => told++);
      await Future<void>.delayed(const Duration(milliseconds: 1300));
      expect(told, 0);
      expect(c.state, LinkState.connected, reason: 'the host answers');
    });

    test('a network that went away without a word: noticed, and connected again when it is back', () async {
      wire.cut = true;
      await until(() => c.state != LinkState.connected);
      wire.cut = false;
      await until(() => c.state == LinkState.connected);
      expect(c.drops, 1);
    });

    test('pictures of a display that is no longer shown are not taken', () async {
      c.want(['pfd']);
      host.socket!.add(videoFrame('pfd'));
      host.socket!.add(videoFrame('mfd'));
      host.socket!.add(jpegFrame('mfd'));
      c.press(['END']);
      host.send({'type': 'welcome', 'host': 'h'});
      await until(() => c.hostName == 'h');
      expect(c.feed('pfd').takeStats(), startsWith('pfd: 1 received'));
      expect(c.feed('mfd').takeStats(), startsWith('mfd: 0 received'));
    });

    test('a page that shows no value gets them now and then, so that the next page has them at once', () async {
      List<Object?> rate(Map<String, dynamic> m) => [m['type'], m['maxHz']];
      c.wantData(true, const [], false);
      expect(rate(await host.next()), ['subscribeData', 2]);
      c.wantData(true, const [], false);
      c.wantData(true);
      expect(rate(await host.next()), ['subscribeData', 60]);
      c.wantData(true, const ['A'], false);
      c.wantData(false);
      expect(rate(await host.next()), ['subscribeData', 2]);
      expect(rate(await host.next()), ['unsubscribeData', null]);
      c.wantData(true, const [], false);
      expect(rate(await host.next()), ['subscribeData', 2]);
      await host.socket!.close();
      await until(() => c.state != LinkState.connected);
      await until(() => c.state == LinkState.connected);
      expect(rate(await host.next()), ['subscribeData', 2], reason: 'the same after the link came back');
    });

    test('a note goes away by itself, and a second one stays its full time', () async {
      host.send({'type': 'identify', 'seconds': 1});
      await until(() => c.identifyUntil != null);
      await Future<void>.delayed(const Duration(milliseconds: 600));
      host.send({'type': 'identify', 'seconds': 1});
      await Future<void>.delayed(const Duration(milliseconds: 600));
      expect(c.identifyUntil, isNotNull);
      await until(() => c.identifyUntil == null);
    });

    test('a display whose pictures stop says so by itself, once', () async {
      c.want(['pfd']);
      final feed = c.feed('pfd')..lastFrameAt = DateTime.now();
      var told = 0;
      feed.addListener(() => told++);
      await Future<void>.delayed(const Duration(milliseconds: 700));
      expect(told, 0);
      feed.lastFrameAt = DateTime.now().subtract(const Duration(seconds: 3));
      await Future<void>.delayed(const Duration(milliseconds: 1300));
      expect(told, 1);
    });
  });

  test('a display says once that no pictures come any more', () {
    final feed = DisplayFeed('pfd');
    var told = 0;
    feed.addListener(() => told++);
    feed.checkStale();
    expect(told, 0, reason: 'none came yet: that is what it shows already');
    feed.lastFrameAt = DateTime.now();
    feed.checkStale();
    feed.lastFrameAt = DateTime.now().subtract(const Duration(seconds: 3));
    feed.checkStale();
    feed.checkStale();
    expect(told, 1);
    feed.dispose();
  });

  test('which items show a value', () {
    Map<String, dynamic> component(Map<String, dynamic> part) => {'def': {'width': 10, 'height': 10, 'parts': [part], 'areas': const []}};
    for (final type in ['glass', 'panel', 'label', 'button', 'knob']) {
      expect(showsValues(item(type)), isFalse, reason: type);
    }
    expect(showsValues(item('asi')), isTrue);
    expect(showsValues(item('component', component({'type': 'rect', 'x': 0, 'y': 0, 'w': 5, 'h': 5}))), isFalse);
    expect(showsValues(item('component', component({'type': 'text', 'x': 0, 'y': 0, 'w': 5, 'h': 5, 'value': 'A'}))), isTrue);
  });

  test('a plate is drawn with a few commands, also on a large screen', () {
    final c = _Counting();
    PanelPainter(const {'style': 'bezel'}).paint(c, const Size(1920, 1080));
    expect(c.calls, inInclusiveRange(5, 20));
  });

  // Shows an airspeed indicator for a second on a 60 Hz screen, with a new value at every frame; the frames that were made.
  Future<int> framesAt(WidgetTester tester, int redraws, [_Drawn? values]) async {
    final v = (values ?? _Drawn(tester))..setVars(['ias']);
    final layout = GaugeLayout(id: 'l', name: 'l', width: 100, height: 100, gauges: [item('asi')]);
    await tester.pumpWidget(Directionality(textDirection: TextDirection.ltr, child: LayoutView(layout: layout, values: v, redrawsPerSecond: redraws)));
    var frames = 0;
    SchedulerBinding.instance.addPersistentFrameCallback((_) => frames++);
    for (var i = 0; i < 60; i++) {
      v.push([50 + i.toDouble()]);
      await tester.pump(const Duration(microseconds: 16667));
    }
    return frames;
  }

  testWidgets('fewer redraws a second than the screen has frames: no frames are made between them', (tester) async {
    expect(await framesAt(tester, 15), inInclusiveRange(10, 20), reason: 'one for each of the 15 redraws');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('never more redraws than the limit, and not many fewer', (tester) async {
    for (final limit in [10, 15, 20, 30]) {
      final v = _Drawn(tester);
      await framesAt(tester, limit, v);
      expect(v.times, inInclusiveRange(limit * 0.6, limit + 2), reason: 'limit $limit');
      await tester.pumpWidget(const SizedBox());
    }
  });

  testWidgets('a value that comes just after a redraw is drawn, also when no other follows', (tester) async {
    final v = _Drawn(tester);
    await framesAt(tester, 15, v);
    v.push([199]);
    for (var i = 0; i < 12; i++) {
      await tester.pump(const Duration(microseconds: 16667));
    }
    expect(v.ias, 199);
    await tester.pumpWidget(const SizedBox());
  });
}
