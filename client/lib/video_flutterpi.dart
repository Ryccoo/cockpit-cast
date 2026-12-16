// Video on Linux boards under flutter-pi (Raspberry Pi): flutter-pi's GStreamer video player plays a
// pipeline that connects to a socket this app listens on (loopback only), parses the H.264 stream the
// host sends and decodes it with the board's V4L2 hardware decoder. The player draws the pictures into
// a Flutter texture.
//
// flutter-pi's player is reached over its own platform channel ("flutter-pi/gstreamerVideoPlayer"); no
// plugin package is needed, so the other platforms are unaffected.

import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart' show visibleForTesting;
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
  @visibleForTesting
  static Duration connectTimeout = const Duration(seconds: 10);
  @visibleForTesting
  static Duration startTimeout = const Duration(seconds: 10);

  /// How long the player may take no frames at all once it shows pictures. A pipeline that stops (a
  /// decoder error flutter-pi does not pass on) stops reading the socket; without this the picture
  /// would freeze, and the decoder would keep asking the host for keyframes, which every device on that
  /// display gets too.
  @visibleForTesting
  static Duration stallTimeout = const Duration(seconds: 3);

  /// Frames that may wait here for the player: while it connects (it starts at a keyframe anyway), and
  /// once it plays (as on Android). More than that and the board decodes slower than the host sends: the
  /// waiting frames are dropped and the decoder waits for the next keyframe, which the host is asked for.
  /// Without this the delay and the memory would grow without limit. Frames already handed over also
  /// wait in the kernel's socket buffers (the send buffer here, and the player's receive buffer, which
  /// Linux grows as needed), so a board that falls behind can be up to about a second behind before
  /// frames are dropped here.
  @visibleForTesting
  static const maxWaitingConnect = 60, maxWaiting = 8;

  /// The socket's send buffer: small (Linux doubles it), so a player that falls behind holds up [_pump]
  /// sooner and frames are dropped here instead of piling up in the kernel.
  static const _sendBuffer = 32 * 1024;

  final ServerSocket _server;
  Socket? _socket;
  final List<Uint8List> _waiting = [];
  bool _pumping = false;
  DateTime? _flushSince; // when the frame being handed over was written, until the player takes it
  bool _needKey = false;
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
    FlutterPiVideoDecoder? d;
    try {
      server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      if (!_initialized) {
        await _channel.invokeMethod('initialize');
        _initialized = true;
      }
      // Arguments: asset, package, uri, format hint, http headers, pipeline.
      final id = await _channel.invokeMethod<int>('create', [null, null, null, null, null, pipeline(server.port)]);
      if (id == null) throw 'no texture';
      d = FlutterPiVideoDecoder._(id, server);
      d._start();
      await _channel.invokeMethod('play', id);
      // The player can fail while it starts (its error arrives before the answer to 'play'); the decoder
      // has then released itself, and the caller must not get it.
      if (d._released) throw 'the player failed as it started';
      AppLog.info('video', 'flutter-pi player $id: pipeline ${pipeline(server.port)}');
      return d;
    } catch (e) {
      AppLog.warn('video', 'no video decoder: $e');
      if (d != null) {
        d.release();
      } else {
        await server?.close();
      }
      return null;
    }
  }

  void _start() {
    _events = EventChannel('flutter.io/videoPlayer/videoEvents$textureId').receiveBroadcastStream().listen(
      (e) {
        if (e is Map && e['event'] == 'initialized' && !_released) {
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
      if (Platform.isLinux) {
        try {
          s.setRawOption(RawSocketOption.fromInt(RawSocketOption.levelSocket, 7 /* SO_SNDBUF */, _sendBuffer));
        } catch (e) {
          AppLog.warn('video', 'player $textureId: send buffer not set ($e)');
        }
      }
      _socket = s;
      // The player sends nothing back; the end of what it sends is the player closing the stream.
      s.listen((_) {}, onDone: () => _fail('the player closed the stream'), onError: (Object e) => _fail('stream: $e'));
      s.done.catchError((Object e) => _fail('stream: $e'));
      _pump();
    }).catchError((Object e) => _fail('socket: $e'));
    // Frames are counted once the player shows pictures, so the JPEG picture stays until then.
    // flutter-pi does not report pictures drawn, so this counts frames the player has taken.
    _report = Timer.periodic(const Duration(milliseconds: 500), (_) {
      final since = _flushSince;
      if (_playing && since != null && DateTime.now().difference(since) > stallTimeout) {
        _fail('the player stopped taking frames');
        return;
      }
      if (!_playing || _count == 0) return;
      final n = _count;
      _count = 0;
      onFrames?.call(n, _width, _height);
    });
  }

  @override
  void decode(Uint8List data, {required bool key, required int width, required int height}) {
    if (_released) return;
    _width = width;
    _height = height;
    if (key) {
      // A keyframe makes the frames before it unnecessary.
      _waiting.clear();
      _needKey = false;
    } else if (_needKey) {
      return;
    }
    final limit = _socket == null ? maxWaitingConnect : maxWaiting;
    if (_waiting.length >= limit) {
      _waiting.clear();
      _needKey = true;
      AppLog.info('video', 'player $textureId: falling behind, $limit frames dropped; waiting for a keyframe');
      onNeedKey?.call();
      return;
    }
    _waiting.add(data);
    _pump();
  }

  /// Hands the waiting frames to the player, one at a time, each after the one before has been taken.
  Future<void> _pump() async {
    final s = _socket;
    if (_pumping || s == null) return;
    _pumping = true;
    try {
      while (_waiting.isNotEmpty && !_released) {
        s.add(_waiting.removeAt(0));
        if (_playing) _count++;
        _flushSince = DateTime.now();
        await s.flush();
        _flushSince = null;
      }
    } catch (e) {
      _fail('write: $e');
    } finally {
      _pumping = false;
    }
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
    _waiting.clear();
    _channel.invokeMethod('dispose', textureId).catchError((_) {});
  }
}
