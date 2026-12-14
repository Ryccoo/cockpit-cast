// Every gauge type paints without errors, and redraws only when a value it shows changes.
// With GAUGE_PNG_DIR set, each gauge is also saved as <type>.png there; with GAUGE_PNG_REF set too, it
// is compared with <type>.png from that folder (saved before a drawing change) and the difference is
// printed: share of pixels that differ visibly, and the largest difference.
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:cockpitcast/gauges/gauge_base.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/gauges/instruments.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

const types = ['asi', 'attitude', 'altimeter', 'turn', 'heading', 'vsi', 'dial', 'cdi', 'adf', 'clock'];
const vars = ['ias', 'pitch', 'bank', 'alt', 'baro', 'turnRate', 'ball', 'hdg', 'hdgBug', 'vs', 'adfCard', 'adfRadial', 'adfSignal', 'battMaster', 'vs0', 'vs1', 'vne', 'rpm'];
const sample = [95.0, 4.0, 12.0, 4500.0, 29.92, 1.5, 0.1, 123.0, 140.0, 500.0, 0.0, 45.0, 1.0, 1.0, 40.0, 48.0, 163.0, 2300.0];

GaugeValues _values() => GaugeValues()
  ..setVars(vars)
  ..push(sample)
  ..push(sample);

Future<void> _paint(GaugePainter g, {String? save, String? ref}) async {
  final rec = ui.PictureRecorder();
  g.paint(ui.Canvas(rec), const ui.Size(400, 400));
  final pic = rec.endRecording();
  if (save != null) {
    final img = await pic.toImage(400, 400);
    final png = await img.toByteData(format: ui.ImageByteFormat.png);
    File(save).writeAsBytesSync(png!.buffer.asUint8List());
    if (ref != null && File(ref).existsSync()) await _compare(img, ref, save);
    img.dispose();
  }
  pic.dispose();
}

Future<void> _compare(ui.Image img, String ref, String name) async {
  final codec = await ui.instantiateImageCodec(File(ref).readAsBytesSync());
  final refImg = (await codec.getNextFrame()).image;
  final a = (await img.toByteData())!.buffer.asUint8List();
  final b = (await refImg.toByteData())!.buffer.asUint8List();
  var visible = 0, worst = 0;
  for (var i = 0; i < a.length; i += 4) {
    var d = 0;
    for (var k = 0; k < 4; k++) {
      d = math.max(d, (a[i + k] - b[i + k]).abs());
    }
    if (d > 24) visible++;
    worst = math.max(worst, d);
  }
  // ignore: avoid_print
  print('${File(name).uri.pathSegments.last}: ${(visible * 400 / a.length).toStringAsFixed(2)}% of pixels differ visibly, largest difference $worst/255');
  refImg.dispose();
}

void main() {
  final out = Platform.environment['GAUGE_PNG_DIR'];
  final ref = Platform.environment['GAUGE_PNG_REF'];

  for (final type in types) {
    test('$type paints', () async {
      final g = makeGauge(type, _values(), const {}, ChangeNotifier())!;
      await _paint(g, save: out == null ? null : '$out/$type.png', ref: ref == null ? null : '$ref/$type.png');
    });
  }

  test('a gauge is stale only when a value it drew changes', () async {
    final v = _values();
    final g = makeGauge('asi', v, const {}, ChangeNotifier())!;
    expect(g.stale, isTrue, reason: 'never drawn');
    await _paint(g);
    expect(g.stale, isFalse);
    v.push(sample); // the same values again (parked, paused)
    expect(g.stale, isFalse);
    v.push([...sample]..[1] = 9); // pitch: not on the airspeed indicator
    await Future<void>.delayed(const Duration(milliseconds: 300)); // past the interpolation
    expect(g.stale, isFalse);
    v.push([...sample]..[0] = 120); // airspeed
    await Future<void>.delayed(const Duration(milliseconds: 300));
    expect(g.stale, isTrue);
    await _paint(g);
    expect(g.stale, isFalse);
  });
}
