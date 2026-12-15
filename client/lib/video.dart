// Video from the host: H.264 decoded by the device's hardware decoder into a texture.
//   Android: MediaCodec (android/.../VideoDecoders.kt).
//   Linux boards under flutter-pi (Raspberry Pi): flutter-pi's GStreamer video player with a pipeline
//   that reads the stream from this app over a local socket and decodes it with the board's V4L2
//   hardware decoder (video_flutterpi.dart).
// Other platforms get JPEG frames.

import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/services.dart';

import 'desktop.dart' show isEmbeddedLinux;
import 'log.dart';
import 'video_flutterpi.dart';

/// Whether this device asks the host for video instead of JPEG frames.
bool get videoSupported => !kIsWeb && (Platform.isAndroid || isEmbeddedLinux);

/// One hardware decoder, drawing into texture [textureId].
abstract class VideoDecoder {
  VideoDecoder(this.textureId);

  final int textureId;

  /// Frames drawn since the last call (reported about every half second), and the picture size.
  void Function(int count, int width, int height)? onFrames;

  /// It lost frames and waits for a keyframe (the host is asked for one).
  void Function()? onNeedKey;

  /// It cannot decode: the feed goes back to JPEG frames.
  void Function(String message)? onError;

  static Future<VideoDecoder?> create() => Platform.isAndroid ? AndroidVideoDecoder.create() : FlutterPiVideoDecoder.create();

  void decode(Uint8List data, {required bool key, required int width, required int height});

  void release();
}

class AndroidVideoDecoder extends VideoDecoder {
  AndroidVideoDecoder._(super.textureId);

  static const _channel = MethodChannel('cockpitcast/video');
  static final Map<int, AndroidVideoDecoder> _all = {};
  static bool _listening = false;

  bool _released = false;

  static Future<VideoDecoder?> create() async {
    if (!_listening) {
      _listening = true;
      _channel.setMethodCallHandler(_onCall);
    }
    try {
      final id = await _channel.invokeMethod<int>('create');
      if (id == null) return null;
      return _all[id] = AndroidVideoDecoder._(id);
    } catch (e) {
      AppLog.warn('video', 'no video decoder: $e');
      return null;
    }
  }

  static Future<void> _onCall(MethodCall call) async {
    final args = (call.arguments as Map).cast<String, Object?>();
    final d = _all[(args['id'] as num?)?.toInt()];
    if (d == null) return;
    switch (call.method) {
      case 'frames':
        d.onFrames?.call((args['count'] as num).toInt(), (args['width'] as num).toInt(), (args['height'] as num).toInt());
      case 'needKey':
        d.onNeedKey?.call();
      case 'error':
        d.onError?.call('${args['message']}');
    }
  }

  @override
  void decode(Uint8List data, {required bool key, required int width, required int height}) {
    if (_released) return;
    _channel.invokeMethod('decode', {'id': textureId, 'data': data, 'key': key, 'width': width, 'height': height});
  }

  @override
  void release() {
    if (_released) return;
    _released = true;
    _all.remove(textureId);
    _channel.invokeMethod('release', {'id': textureId});
  }
}
