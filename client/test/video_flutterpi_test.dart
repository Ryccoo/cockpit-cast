// The flutter-pi video decoder without a board: flutter-pi's player is a fake on the method channel,
// and the test plays its part on the socket (connects, reads the stream, sends 'initialized').

import 'dart:async';
import 'dart:io';

import 'package:cockpitcast/desktop.dart';
import 'package:cockpitcast/host_connection.dart' show videoRetryDelay;
import 'package:cockpitcast/video.dart';
import 'package:cockpitcast/video_flutterpi.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

const _channel = MethodChannel('flutter-pi/gstreamerVideoPlayer');
const _id = 7;

class _FakePlayer {
  final calls = <String>[];
  int? port;
  bool failOnPlay = false;
  StreamController<Object?>? _events;
  MockStreamHandlerEventSink? _sink;

  void install() {
    final m = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    m.setMockMethodCallHandler(_channel, (call) async {
      calls.add(call.method);
      if (call.method == 'create') {
        final pipeline = (call.arguments as List)[5] as String;
        port = int.parse(RegExp(r'port=(\d+)').firstMatch(pipeline)!.group(1)!);
        return _id;
      }
      if (call.method == 'play' && failOnPlay) {
        // The pipeline fails as it starts: the error event arrives before the answer to 'play'.
        _sink!.error(code: 'pipeline', message: 'could not open the decoder');
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
      return null;
    });
    m.setMockStreamHandler(
      const EventChannel('flutter.io/videoPlayer/videoEvents$_id'),
      MockStreamHandler.inline(onListen: (args, sink) {
        _sink = sink;
        _events = StreamController<Object?>();
        _events!.stream.listen(sink.success);
      }),
    );
  }

  void initialized() => _events!.add({'event': 'initialized', 'width': 1024, 'height': 768});

  /// Connects like GStreamer's tcpclientsrc.
  Future<Socket> connect() => Socket.connect(InternetAddress.loopbackIPv4, port!);
}

Uint8List _frame(int marker, [int size = 4]) => Uint8List(size)..fillRange(0, size, marker);

Future<void> _settle() => Future<void>.delayed(const Duration(milliseconds: 50));

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _FakePlayer player;
  final open = <Socket>[];

  setUp(() {
    player = _FakePlayer()..install();
    FlutterPiVideoDecoder.connectTimeout = const Duration(seconds: 10);
    FlutterPiVideoDecoder.startTimeout = const Duration(seconds: 10);
    FlutterPiVideoDecoder.stallTimeout = const Duration(seconds: 3);
  });

  tearDown(() async {
    for (final s in open) {
      s.destroy();
    }
    open.clear();
  });

  Future<FlutterPiVideoDecoder> create() async => (await FlutterPiVideoDecoder.create())! as FlutterPiVideoDecoder;

  test('flutter-pi is told by the running program', () {
    expect(isFlutterPiExecutable('/home/pi/cockpitcast/flutter-pi'), isTrue);
    expect(isFlutterPiExecutable('/usr/local/bin/flutter-pi'), isTrue);
    expect(isFlutterPiExecutable('/opt/cockpitcast/cockpitcast'), isFalse);
    expect(isFlutterPiExecutable('/usr/bin/flutter-pi-helper'), isFalse);
  });

  test('frames before the player connects wait, from the last keyframe on', () async {
    final d = await create();
    expect(player.calls, containsAllInOrder(['create', 'play']));
    d.decode(_frame(1), key: false, width: 1024, height: 768);
    d.decode(_frame(2), key: true, width: 1024, height: 768);
    d.decode(_frame(3), key: false, width: 1024, height: 768);
    final s = await player.connect();
    open.add(s);
    final got = <int>[];
    s.listen(got.addAll);
    await _settle();
    expect(got, [2, 2, 2, 2, 3, 3, 3, 3]);
    d.release();
  });

  test('no frames are reported until the player shows pictures', () async {
    final d = await create();
    final reported = <int>[];
    d.onFrames = (n, w, h) => reported.add(n);
    final s = await player.connect();
    open.add(s);
    s.listen((_) {});
    d.decode(_frame(1), key: true, width: 1024, height: 768);
    await Future<void>.delayed(const Duration(milliseconds: 700));
    expect(reported, isEmpty); // the JPEG picture stays meanwhile
    player.initialized();
    await _settle();
    d.decode(_frame(2), key: false, width: 1024, height: 768);
    await Future<void>.delayed(const Duration(milliseconds: 600));
    expect(reported, [1]);
    d.release();
  });

  test('a player that falls behind: frames are dropped and a keyframe is asked for', () async {
    final d = await create();
    var needKey = 0;
    d.onNeedKey = () => needKey++;
    final s = await player.connect();
    open.add(s);
    // The player reads nothing (no listener): the decoder is behind.
    // Big frames fill the socket buffers, so the frames after them wait in the decoder.
    for (var i = 0; i < 64; i++) {
      d.decode(_frame(1, 1 << 20), key: i == 0, width: 1024, height: 768);
      await Future<void>.delayed(Duration.zero);
    }
    expect(needKey, greaterThanOrEqualTo(1));
    final asked = needKey;
    // Until the next keyframe nothing is queued (no more asking either).
    d.decode(_frame(2), key: false, width: 1024, height: 768);
    expect(needKey, asked);
    d.decode(_frame(3), key: true, width: 1024, height: 768);
    expect(needKey, asked);
    d.release();
  });

  test('a player that never connects: the decoder gives up', () async {
    FlutterPiVideoDecoder.connectTimeout = const Duration(milliseconds: 100);
    final d = await create();
    final errors = <String>[];
    d.onError = errors.add;
    await Future<void>.delayed(const Duration(milliseconds: 300));
    expect(errors, ['the player did not connect']);
    expect(player.calls, contains('dispose'));
  });

  test('a player that connects but shows no picture: the decoder gives up', () async {
    FlutterPiVideoDecoder.connectTimeout = const Duration(milliseconds: 100);
    FlutterPiVideoDecoder.startTimeout = const Duration(milliseconds: 100);
    final d = await create();
    final errors = <String>[];
    d.onError = errors.add;
    final s = await player.connect();
    open.add(s);
    s.listen((_) {});
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(errors, ['the player showed no picture']);
  });

  test('a player that shows pictures in time is kept', () async {
    FlutterPiVideoDecoder.connectTimeout = const Duration(milliseconds: 100);
    FlutterPiVideoDecoder.startTimeout = const Duration(milliseconds: 100);
    final d = await create();
    final errors = <String>[];
    d.onError = errors.add;
    final s = await player.connect();
    open.add(s);
    s.listen((_) {});
    player.initialized();
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(errors, isEmpty);
    d.release();
  });

  test('release closes the stream and disposes of the player, once', () async {
    final d = await create();
    final errors = <String>[];
    d.onError = errors.add;
    final s = await player.connect();
    open.add(s);
    final closed = Completer<void>();
    s.listen((_) {}, onDone: closed.complete);
    await _settle();
    d.release();
    d.release();
    await closed.future.timeout(const Duration(seconds: 2));
    expect(player.calls.where((c) => c == 'dispose'), hasLength(1));
    expect(errors, isEmpty); // releasing is not a failure
    d.decode(_frame(1), key: true, width: 1024, height: 768); // ignored
  });

  test('the player closing the stream is a failure', () async {
    final d = await create();
    final errors = <String>[];
    d.onError = errors.add;
    final s = await player.connect();
    s.listen((_) {});
    await _settle();
    s.destroy();
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(errors, ['the player closed the stream']);
    expect(d, isA<VideoDecoder>());
  });

  test('a player that stops taking frames once it plays is a failure', () async {
    FlutterPiVideoDecoder.stallTimeout = const Duration(milliseconds: 300);
    final d = await create();
    final errors = <String>[];
    d.onError = errors.add;
    final s = await player.connect();
    open.add(s);
    player.initialized();
    await _settle();
    // The player reads nothing from now on: the socket buffers fill and the hand-over stalls.
    for (var i = 0; i < 40 && errors.isEmpty; i++) {
      d.decode(_frame(1, 1 << 20), key: true, width: 1024, height: 768);
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    await Future<void>.delayed(const Duration(seconds: 1));
    expect(errors, ['the player stopped taking frames']);
    expect(player.calls, contains('dispose'));
  });

  test('a player that fails as it starts gives no decoder', () async {
    player.failOnPlay = true;
    final d = await FlutterPiVideoDecoder.create();
    expect(d, isNull);
    expect(player.calls.where((c) => c == 'dispose'), hasLength(1));
  });

  test('video is tried again after a failure, waiting longer each time', () {
    expect(videoRetryDelay(1), const Duration(minutes: 1));
    expect(videoRetryDelay(2), const Duration(minutes: 2));
    expect(videoRetryDelay(5), const Duration(minutes: 16));
    expect(videoRetryDelay(6), const Duration(minutes: 30));
    expect(videoRetryDelay(20), const Duration(minutes: 30));
  });
}
