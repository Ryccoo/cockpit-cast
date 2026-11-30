import 'dart:convert';
import 'dart:typed_data';

import 'package:cockpitcast/protocol.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a video frame from the host is read with its display, size and keyframe flag', () {
    final id = ascii.encode('pfd');
    final data = [0, 0, 0, 1, 0x67, 0x4d];
    final b = ByteData(22 + id.length + data.length);
    final bytes = b.buffer.asUint8List();
    bytes.setAll(0, ascii.encode('CLV1'));
    b.setUint32(4, 42, Endian.little);
    b.setFloat64(8, 1234.5, Endian.little);
    b.setUint16(16, 1024, Endian.little);
    b.setUint16(18, 768, Endian.little);
    b.setUint8(20, 1);
    b.setUint8(21, id.length);
    bytes.setAll(22, id);
    bytes.setAll(22 + id.length, data);
    final v = parseVideo(bytes)!;
    expect(v.display, 'pfd');
    expect(v.number, 42);
    expect(v.hostTimeMs, 1234.5);
    expect([v.width, v.height], [1024, 768]);
    expect(v.key, isTrue);
    expect(v.data, data);
    expect(parseFrame(bytes), isNull);
  });

  test('subscribe asks for video only when the device can play it', () {
    expect(jsonDecode(subscribeMessage('pfd', 30))['video'], isNull);
    expect(jsonDecode(subscribeMessage('pfd', 30, video: true))['video'], 'h264');
  });
}
