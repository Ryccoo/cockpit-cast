// Video from the host: H.264 decoded by the device's hardware decoder into a texture (Android:
// android/.../VideoDecoders.kt). Other platforms get JPEG frames.

import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/services.dart';

import 'log.dart';

/// Whether this device asks the host for video instead of JPEG frames.
bool get videoSupported => !kIsWeb && Platform.isAndroid;

/// One hardware decoder, drawing into texture [textureId].
class VideoDecoder {
  VideoDecoder._(this.textureId);

  static const _channel = MethodChannel('cockpitcast/video');
  static final Map<int, VideoDecoder> _all = {};
  static bool _listening = false;

  final int textureId;

  /// Frames drawn since the last call (reported about every half second), and the picture size.
  void Function(int count, int width, int height)? onFrames;

  /// It lost frames and waits for a keyframe (the host is asked for one).
  void Function()? onNeedKey;

  /// It cannot decode: the feed goes back to JPEG frames.
  void Function(String message)? onError;

  bool _released = false;

  static Future<VideoDecoder?> create() async {
    if (!_listening) {
      _listening = true;
      _channel.setMethodCallHandler(_onCall);
    }
    try {
      final id = await _channel.invokeMethod<int>('create');
      if (id == null) return null;
      return _all[id] = VideoDecoder._(id);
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

  void decode(Uint8List data, {required bool key, required int width, required int height}) {
    if (_released) return;
    _channel.invokeMethod('decode', {'id': textureId, 'data': data, 'key': key, 'width': width, 'height': height});
  }

  void release() {
    if (_released) return;
    _released = true;
    _all.remove(textureId);
    _channel.invokeMethod('release', {'id': textureId});
  }
}
