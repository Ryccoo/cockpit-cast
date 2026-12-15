// Video on Linux boards under flutter-pi (Raspberry Pi): flutter-pi's GStreamer video player plays a
// pipeline that connects to a socket this app listens on (loopback only), parses the H.264 stream the
// host sends and decodes it with the board's V4L2 hardware decoder. The player draws the pictures into
// a Flutter texture.
//
// flutter-pi's player is reached over its own platform channel ("flutter-pi/gstreamerVideoPlayer"); no
// plugin package is needed, so the other platforms are unaffected.

import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';

import 'log.dart';
import 'video.dart';

class FlutterPiVideoDecoder extends VideoDecoder {
  FlutterPiVideoDecoder._(super.textureId, this._server);

  static const _channel = MethodChannel('flutter-pi/gstreamerVideoPlayer');
  static bool _initialized = false;

  /// How long the player has to connect to the socket, and to show its first picture, before this
  /// decoder gives up (JPEG frames then). flutter-pi logs pipeline errors but does not always pass them
  /// on, so a pipeline that fails is noticed this way.
  static const connectTimeout = Duration(seconds: 10);
  static const startTimeout = Duration(seconds: 10);

  /// Frames kept while the player connects; older ones are dropped (it starts at a keyframe anyway).
  static const _maxPending = 60;

  final ServerSocket _server;
  Socket? _socket;
  final List<Uint8List> _pending = [];
  StreamSubscription<dynamic>? _events;
  Timer? _report;
  Timer? _connectTimer;
  Timer? _startTimer;
  bool _playing = false;
  int _count = 0, _width = 0, _height = 0;
  bool _released = false;

  /// The pipeline: the stream from this app, parsed, decoded by the hardware decoder, into flutter-pi's
  /// sink (it has to be the appsink called "sink"). COCKPITCAST_VIDEO_PIPELINE replaces it for testing
  /// ("{port}" stands for the socket's port).
  static String pipeline(int port) =>
      (Platform.environment['COCKPITCAST_VIDEO_PIPELINE'] ??
              // do-timestamp: each picture is stamped with its arrival time. Without it the parser makes up
              // timestamps at exactly the stream's frame rate; the host sends slightly fewer (29.9 a second),
              // so pictures fall further behind their timestamps, and after a few minutes the sink drops
              // nearly all of them as late (about 1 a second shown on a Pi 2 after 15 minutes).
              // typefind gives the stream its exact format (a caps filter leaves it unfixed and fails).
              // sync=false: each picture is shown as soon as it is decoded. With sync on, the sink drops
              // pictures more than 20 ms late, and the Pi 2's decoder alone takes about 45 ms; measured
              // on a Pi 2: 29.9 pictures a second and none dropped, against 27.3 and hitches of up to
              // 345 ms. Needs flutter-pi with https://github.com/ardera/flutter-pi/pull/547 (the
              // download has it, client/tool/build-flutterpi-runner.sh); an older flutter-pi syncs
              // anyway, and then ts-offset (shown 50 ms after arrival) keeps the decoder's time from
              // counting as late.
              'tcpclientsrc host=127.0.0.1 port={port} do-timestamp=true ! typefind ! h264parse ! v4l2h264dec ! appsink name=sink sync=false ts-offset=50000000')
          .replaceAll('{port}', '$port');

  static Future<VideoDecoder?> create() async {
    ServerSocket? server;
    try {
      server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      if (!_initialized) {
        await _channel.invokeMethod('initialize');
        _initialized = true;
      }
      // Arguments: asset, package, uri, format hint, http headers, pipeline.
      final id = await _channel.invokeMethod<int>('create', [null, null, null, null, null, pipeline(server.port)]);
      if (id == null) throw 'no texture';
      final d = FlutterPiVideoDecoder._(id, server);
      d._start();
      await _channel.invokeMethod('play', id);
      AppLog.info('video', 'flutter-pi player $id: pipeline ${pipeline(server.port)}');
      return d;
    } catch (e) {
      AppLog.warn('video', 'no video decoder: $e');
      await server?.close();
      return null;
    }
  }

  void _start() {
    _events = EventChannel('flutter.io/videoPlayer/videoEvents$textureId').receiveBroadcastStream().listen(
      (e) {
        if (e is Map && e['event'] == 'initialized') {
          _playing = true;
          _startTimer?.cancel();
          AppLog.info('video', 'player $textureId: ${e['width']}x${e['height']}');
        }
      },
      onError: (Object e) => _fail('player: $e'),
    );
    _connectTimer = Timer(connectTimeout, () => _fail('the player did not connect'));
    _startTimer = Timer(connectTimeout + startTimeout, () {
      if (!_playing) _fail('the player showed no picture');
    });
    _server.first.then((s) {
      _connectTimer?.cancel();
      if (_released) {
        s.destroy();
        return;
      }
      s.setOption(SocketOption.tcpNoDelay, true);
      _socket = s;
      s.done.then((_) => _fail('the player closed the stream'), onError: (Object e) => _fail('stream: $e'));
      for (final f in _pending) {
        _write(f);
      }
      _pending.clear();
    }).catchError((Object e) => _fail('socket: $e'));
    _report = Timer.periodic(const Duration(milliseconds: 500), (_) {
      if (_count == 0) return;
      final n = _count;
      _count = 0;
      onFrames?.call(n, _width, _height);
    });
  }

  void _write(Uint8List data) {
    try {
      _socket!.add(data);
      _count++;
    } catch (e) {
      _fail('write: $e');
    }
  }

  @override
  void decode(Uint8List data, {required bool key, required int width, required int height}) {
    if (_released) return;
    _width = width;
    _height = height;
    if (_socket == null) {
      if (key) _pending.clear();
      _pending.add(data);
      if (_pending.length > _maxPending) _pending.removeAt(0);
      return;
    }
    _write(data);
  }

  void _fail(String message) {
    if (_released) return;
    onError?.call(message);
    release();
  }

  @override
  void release() {
    if (_released) return;
    _released = true;
    _connectTimer?.cancel();
    _startTimer?.cancel();
    _report?.cancel();
    _events?.cancel();
    _socket?.destroy();
    _server.close();
    _pending.clear();
    _channel.invokeMethod('dispose', textureId).catchError((_) {});
  }
}
