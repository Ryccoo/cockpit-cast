// A display in a layout (a bezel) whose pictures stopped: it says so, and only then. The whole way is tested, from what the
// host sends to what the screen shows; the host is a small one of the test's own.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:cockpitcast/display_view.dart';
import 'package:cockpitcast/displays_screen.dart';
import 'package:cockpitcast/host_connection.dart';
import 'package:cockpitcast/settings.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

/// Sends a layout with the PFD in a small part of it, and pictures when told to.
class _Host {
  _Host(this.picture);
  final Uint8List picture;
  HttpServer? _server;
  WebSocket? _app;
  int get port => _server!.port;
  final asked = <String>[];

  Future<void> start([int port = 0]) async {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
    _server!.listen((r) async {
      final app = await WebSocketTransformer.upgrade(r);
      app.listen((m) => asked.add('${(jsonDecode(m as String) as Map)['type']}'));
      send({
        'type': 'layouts',
        'layouts': [
          {
            'id': 'bezel',
            'name': 'Bezel',
            'width': 800,
            'height': 600,
            'gauges': [
              {'id': 'd', 'type': 'glass', 'x': 100, 'y': 100, 'w': 60, 'h': 40, 'options': {'display': 'pfd'}},
            ],
          },
          {'id': 'other', 'name': 'Other', 'width': 800, 'height': 600, 'gauges': <Object>[]},
        ],
      }, app);
      displays(live: true, to: app);
      status(sim: true, to: app);
      page('bezel', app);
      _app = app;
    });
  }

  void send(Map<String, dynamic> m, [WebSocket? to]) => (to ?? _app)!.add(jsonEncode(m));
  void displays({required bool live, WebSocket? to}) => send({
        'type': 'displays',
        'displays': [
          {'id': 'pfd', 'name': 'Pilot', 'width': 8, 'height': 6, 'live': live},
        ],
      }, to);
  void status({required bool sim, WebSocket? to}) => send({
        'type': 'status',
        'sim': {'connected': sim, 'inFlight': sim},
        'capture': {'connected': sim, 'injector': sim ? 'connected' : 'waiting'},
      }, to);
  void page(String layout, [WebSocket? to]) => send({
        'type': 'screens',
        'screens': [
          {'id': '1', 'name': 'One', 'mode': 'glass', 'show': {'kind': 'layout', 'id': layout}},
        ],
      }, to);
  void sendPicture() {
    final head = ByteData(21), bytes = head.buffer.asUint8List();
    bytes.setAll(0, ascii.encode('CLF1'));
    head.setUint16(16, 8, Endian.little);
    head.setUint16(18, 6, Endian.little);
    head.setUint8(20, 3);
    _app!.add([...bytes, ...ascii.encode('pfd'), ...picture]);
  }

  Future<void> stop() async {
    final server = _server, app = _app;
    _server = _app = null;
    asked.clear();
    await server?.close(force: true);
    await app?.close();
  }
}

Future<Uint8List> _png() async {
  final r = ui.PictureRecorder();
  Canvas(r).drawRect(const Rect.fromLTWH(0, 0, 8, 6), Paint()..color = Colors.blue);
  final image = await r.endRecording().toImage(8, 6);
  return (await image.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
}

void main() {
  /// Shows the layout with a picture in it, then does [then] with real time and real sockets.
  void screenTest(String what, Future<void> Function(WidgetTester tester, _Host host, Future<void> Function(bool Function() ok) until) then) {
    testWidgets(what, (tester) async {
      await tester.runAsync(() async {
        Future<void> until(bool Function() ok) async {
          for (var i = 0; i < 400 && !ok(); i++) {
            await Future<void>.delayed(const Duration(milliseconds: 20));
            await tester.pump();
          }
          expect(ok(), isTrue);
        }

        final host = _Host(await _png());
        await host.start();
        final settings = Settings(clientName: 'test', host: '127.0.0.1', port: host.port, outputs: [OutputConfig()]);
        await tester.pumpWidget(MaterialApp(home: DisplaysScreen(settings: settings)));
        await until(() => host.asked.contains('subscribe'));
        host.sendPicture();
        await until(() => _picture.evaluate().isNotEmpty);
        await then(tester, host, until);
        await tester.pumpWidget(const SizedBox());
        await host.stop();
      });
    });
  }

  screenTest('the host is gone: the last picture says so, in the display itself; it is right again when the host is back', (tester, host, until) async {
    expect(_note('Pilot'), findsNothing);
    final port = host.port;
    await host.stop();
    await until(() => _note('Retrying').evaluate().isNotEmpty);
    expect(_note('Pilot'), findsOneWidget);
    expect(tester.takeException(), isNull, reason: 'it fits in a small display');
    await host.start(port);
    await until(() => host.asked.contains('subscribe'));
    host.sendPicture();
    await until(() => _note('').evaluate().isEmpty && _picture.evaluate().isNotEmpty);
  });

  screenTest('a picture that stands still says nothing: the host sends it only once', (tester, host, until) async {
    await Future<void>.delayed(const Duration(milliseconds: 2700));
    await tester.pump();
    expect(_note(''), findsNothing);
    expect(_picture, findsOneWidget);
    host.displays(live: false);
    await until(() => _note('Waiting for frames').evaluate().isNotEmpty);
    host.displays(live: true); // looked at again, and the same picture as before
    await until(() => _note('').evaluate().isEmpty);
  });

  screenTest('the sim is closed: the last picture says so', (tester, host, until) async {
    host.displays(live: false);
    host.status(sim: false);
    await until(() => _note('Waiting for the sim').evaluate().isNotEmpty);
  });

  screenTest('video goes on also while the display stands still: when none comes, it says so', (tester, host, until) async {
    _feed(tester)
      ..textureId = 7
      ..showingVideo = true
      ..lastFrameAt = DateTime.now().subtract(const Duration(seconds: 3));
    await until(() => _note('Waiting for frames').evaluate().isNotEmpty);
  });

  screenTest('back on this page, or resumed: the note does not flash up before a picture can be there, and comes when none does', (tester, host, until) async {
    for (final (away, back) in [
      (() => host.page('other'), () => host.page('bezel')),
      (() => host.send({'type': 'paused', 'paused': true}), () => host.send({'type': 'paused', 'paused': false})),
    ]) {
      final feed = _feed(tester);
      away();
      await until(() => find.byType(GlassItemView).evaluate().isEmpty);
      host.displays(live: false); // nobody looks at it
      feed.lastFrameAt = DateTime.now().subtract(const Duration(seconds: 9));
      await Future<void>.delayed(const Duration(milliseconds: 700));
      back();
      await until(() => _picture.evaluate().isNotEmpty);
      for (var i = 0; i < 10; i++) {
        await tester.pump();
        expect(_note(''), findsNothing);
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
      await until(() => _note('Waiting for frames').evaluate().isNotEmpty);
    }
  });

  testWidgets('video: it says so when it stops, over the last picture, and not before', (tester) async {
    final feed = DisplayFeed('pfd')
      ..textureId = 7
      ..showingVideo = true
      ..width = 8
      ..height = 6
      ..lastFrameAt = DateTime.now();
    var asked = 0;
    await tester.pumpWidget(MaterialApp(home: GlassItemView(feed: feed, waitingFor: (id) => 'waits ${++asked}')));
    expect(find.textContaining('waits'), findsNothing);
    expect(asked, 0, reason: 'nothing to ask for while pictures come');
    feed.checkStale();
    feed.lastFrameAt = DateTime.now().subtract(const Duration(seconds: 3));
    feed.checkStale();
    await tester.pump();
    expect(find.text('PFD\nwaits 1'), findsOneWidget);
    expect(find.byType(Texture), findsOneWidget);
    feed.checkStale();
    expect(tester.binding.hasScheduledFrame, isFalse, reason: 'nothing is drawn again while it waits');
    feed.dispose();
  });
}

DisplayFeed _feed(WidgetTester tester) => tester.widget<GlassItemView>(find.byType(GlassItemView)).feed;
final _picture = find.descendant(of: find.byType(GlassItemView), matching: find.byType(ClipRect));
Finder _note(String text) => find.descendant(of: find.byType(GlassItemView), matching: find.textContaining(text));
