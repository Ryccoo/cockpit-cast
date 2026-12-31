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

const types = ['asi', 'attitude', 'altimeter', 'turn', 'heading', 'vsi', 'dial', 'cdi', 'hsi', 'adf', 'clock'];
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

/// Notes the images that are drawn: which, which part of it, and where.
class _Images implements ui.Canvas {
  final drawn = <(ui.Image, ui.Rect, ui.Rect)>[];
  @override
  void drawImageRect(ui.Image image, ui.Rect src, ui.Rect dst, ui.Paint paint) => drawn.add((image, src, dst));
  @override
  dynamic noSuchMethod(Invocation invocation) => null;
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

  test('the altimeter with a drum paints at any height, and only when the height or the pressure changes', () async {
    final v = _values(), g = makeGauge('altimeter', v, const {'style': 'drum'}, ChangeNotifier())!;
    expect(g, isA<DrumAltimeterGauge>());
    expect([const <String, dynamic>{}, const {'style': 'later'}].map((o) => makeGauge('altimeter', v, o, ChangeNotifier())), everyElement(isA<AltimeterGauge>()));
    await _paint(g, save: out == null ? null : '$out/altimeter-drum.png');
    v.push(sample);
    expect(g.stale, isFalse);
    var now = sample;
    for (final (key, value) in [('alt', 19990.0), ('alt', 0.0), ('alt', -260.0), ('alt', 123456.0), ('baro', 30.42)]) {
      now = [...now]..[vars.indexOf(key)] = value; // (only this one: the others stay where they are)
      v
        ..push(now)
        ..push(now);
      expect(g.stale, isTrue, reason: '$key $value');
      await _paint(g);
      expect(g.stale, isFalse, reason: '$key $value');
    }
    g.dispose();
  });

  test('the altimeter with a drum: each reel stands at its number, at any size', () {
    final v = GaugeValues()..setVars(const ['alt', 'baro']), g = makeGauge('altimeter', v, const {'style': 'drum'}, ChangeNotifier())!;
    for (final size in [173.3, 400.0, 1080.0]) {
      for (final alt in [0.0, 950.0, 985.0, 12340.0, 19985.0, 34020.0, 99999.0]) {
        v
          ..push([alt, 29.92])
          ..push([alt, 29.92]);
        g.paint(ui.Canvas(ui.PictureRecorder()), ui.Size(size, size)); // (sets the size)
        final c = _Images(), reels = altimeterReels(alt);
        g.drawDynamic(c);
        for (final (i, x, count, pitch) in [(0, -84.0, 10, 52.0), (1, -37.0, 10, 52.0), (2, 10.0, 10, 52.0), (3, 71.0, 5, 40.0)]) {
          final (image, from, to) = c.drawn.singleWhere((d) => (d.$3.center.dx - x).abs() < 0.01 && (d.$3.height - 80).abs() < 0.01);
          expect(to.center.dy, closeTo(-54, 0.01));
          expect(count + 1.5 - from.center.dy / g.pxPerUnit / pitch, closeTo(reels[i], 1e-6), reason: '$alt, reel $i, size $size');
          expect([from.top >= 0, from.bottom <= image.height], [true, true], reason: 'inside the image');
        }
      }
    }
  });

  test('the altimeter with a drum: the needle, the stripes and NEG', () async {
    Future<bool Function(double x, double y)> bright(double alt) async {
      final v = GaugeValues()..setVars(const ['alt', 'baro'])..push([alt, 29.92])..push([alt, 29.92]), rec = ui.PictureRecorder();
      makeGauge('altimeter', v, const {'style': 'drum'}, ChangeNotifier())!.paint(ui.Canvas(rec), const ui.Size(400, 400));
      final px = (await (await rec.endRecording().toImage(400, 400)).toByteData())!;
      return (x, y) => px.getUint8(((200 + y).round() * 400 + (200 + x).round()) * 4 + 1) > 120;
    }

    // A number stands in the middle of every reel, whichever it is: 11,110 to 99,990. (Which one: host/test/gauges.test.mjs.
    // Letters are blocks here.) The needle at 110 to 990 feet: only the thin part of it lies over a reel.
    for (var d = 1; d < 10; d++) {
      final b = await bright(d * 11110);
      for (final x in [-84.0, -37.0, 10.0, 71.0]) {
        final seen = [for (var i = -14; i <= 14; i++) if (b(x + i, -54)) 1].length;
        expect(seen, greaterThan(20), reason: 'the reel at $x, at ${d * 11110} feet');
      }
    }
    // Once round in 1000 feet. (Between the numbers, where the face is dark.)
    for (final (alt, x, y) in [(4250.0, 118.0, 0.0), (4500.0, 0.0, 118.0), (4750.0, -118.0, 0.0)]) {
      for (final other in [4250.0, 4500.0, 4750.0]) {
        expect((await bright(other))(x, y), other == alt, reason: 'the needle at $other feet, seen at $x,$y');
      }
    }
    // Bright points in the first reel, above the middle, where NEG does not reach: some of 68 for the stripes.
    // KEEP IN SYNC with host/test/gauges.test.mjs (the same points)
    Future<int> marks(double alt) async {
      final b = await bright(alt);
      return [for (var y = -74.0; y <= -68; y += 2) for (var x = -100.0; x <= -68; x += 2) if (b(x, y)) 1].length;
    }
    expect(await marks(4500), inInclusiveRange(10, 50));
    expect(await marks(-260), 0);
  });

  test('without data yet: every gauge is drawn once, not again and again', () async {
    final untold = GaugeValues()..setVars(vars);
    expect([untold.get('baro'), untold.get('baro', 29.92)], [0, 29.92], reason: 'a dial for the pressure stands at 0, the altimeter at 29.92');
    for (final (type, options) in [for (final t in types) (t, const <String, dynamic>{}), ('altimeter', const <String, dynamic>{'style': 'drum'})]) {
      final g = makeGauge(type, GaugeValues()..setVars(vars), options, ChangeNotifier())!; // (the host told the names, and no values)
      await _paint(g);
      expect(g.stale, isFalse, reason: '$type $options');
    }
  });

  test('the reels of a counter stand at the height, and turn on like those of an aircraft', () {
    // KEEP IN SYNC with host/test/gauges.test.mjs (the same heights)
    for (final (alt, reels) in [
      (0.0, [0, 0, 0, 0]),
      (34020.0, [3, 4, 0, 1]),
      (12340.0, [1, 2, 3, 2]),
      (950.0, [0, 0, 9, 2.5]),
      (980.0, [0, 0, 9, 4]),
      (985.0, [0, 0.25, 9.25, 4.25]),
      (19985.0, [1.25, 9.25, 9.25, 4.25]),
      (20000.0, [2, 0, 0, 0]),
      (100000.0, [0, 0, 0, 0]),
      (-260.0, [0, 0, 2, 3]),
    ]) {
      final now = altimeterReels(alt);
      for (var i = 0; i < 4; i++) {
        expect(now[i], closeTo(reels[i], 1e-6), reason: '$alt, reel $i');
      }
    }
  });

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

  const nav = {
    'hdg': 90.0, 'nav1Obs': 20.0, 'nav1Cdi': 30.0, 'nav1Gsi': 5.0, 'nav1ToFrom': 1.0, 'nav1HasNav': 1.0, 'nav1HasGs': 1.0, 'nav2Obs': 40.0, 'nav2ToFrom': 2.0, 'nav2HasNav': 1.0, //
    'gpsObs': 350.0, 'gpsCdi': 10.0, 'gpsGsi': 3.0, 'gpsToFrom': 1.0, 'gpsHasNav': 1.0, 'gpsHasGs': 1.0, 'gpsDist': 9.0, 'gpsDrives': 1.0, 'navSelected': 2.0,
  };
  GaugeValues told([Map<String, double> other = const {}]) {
    final sent = {...nav, ...other};
    return GaugeValues()
      ..setVars([...sent.keys])
      ..push([...sent.values])
      ..push([...sent.values]);
  }

  for (final type in ['cdi', 'hsi']) {
    test('$type: the radio or the GPS it is set to, or what the cockpit shows', () {
      String source(Map<String, dynamic> options, [Map<String, double> other = const {}]) => (makeGauge(type, told(other), options, ChangeNotifier())! as NavSource).navSource();
      expect(source({}), 'nav1');
      expect(source({'nav': 2}), 'nav2');
      expect(source({'source': 'gps'}, {'gpsDrives': 0}), 'gps');
      expect(source({'source': 'auto'}), 'gps');
      expect(source({'source': 'auto'}, {'gpsDrives': 0}), 'nav2');
      expect(source({'source': 'auto'}, {'gpsDrives': 0, 'navSelected': 1}), 'nav1');
      expect(source({'source': 'auto'}, {'gpsDrives': 0, 'navSelected': 0}), 'nav1');
      expect(source({'source': 'later', 'nav': 2}), 'nav2');
    });

    test('$type: drawn again for the values of its source only', () async {
      final v = told(), g = makeGauge(type, v, const {'source': 'gps'}, ChangeNotifier())!;
      Future<bool> after(String key, double value) async {
        final now = {...nav, key: value};
        v
          ..push([...now.values])
          ..push([...now.values]);
        return g.stale;
      }

      await _paint(g);
      expect(g.stale, isFalse);
      for (final key in ['nav1Obs', 'nav1Cdi', 'nav1HasNav', 'gpsDist', 'navSelected', 'gpsDrives']) {
        expect(await after(key, 3), isFalse, reason: key);
      }
      for (final (key, value) in [('gpsObs', 10.0), ('gpsCdi', -20.0), ('gpsGsi', 40.0), ('gpsToFrom', 2.0), ('gpsHasNav', 0.0), ('gpsHasGs', 0.0)]) {
        expect(await after(key, value), isTrue, reason: key);
      }
      for (final flag in [{'gpsHasNav': 0.0}, {'gpsToFrom': 0.0}, {'gpsToFrom': 2.0}]) {
        await _paint(makeGauge(type, told(flag), const {'source': 'gps'}, ChangeNotifier())!);
      }
    });
  }

  test('the needles point to where the course and the glide path are', () async {
    // Above the glide path and left of the course the sim says more than 0 for both: fly down and to the right.
    Future<bool Function(double x, double y)> bright(String type, [Map<String, double> other = const {}]) async {
      final v = told({'hdg': 0, 'nav1Obs': 0, 'nav1Cdi': 63.5, 'nav1Gsi': 63.5, ...other});
      final rec = ui.PictureRecorder();
      makeGauge(type, v, const {'nav': 1}, ChangeNotifier())!.paint(ui.Canvas(rec), const ui.Size(400, 400));
      final img = await rec.endRecording().toImage(400, 400);
      final px = (await img.toByteData())!;
      return (x, y) => px.getUint8(((200 + y).round() * 400 + (200 + x).round()) * 4 + 1) > 120; // (green: white and the radio's colour have it)
    }

    final cdi = await bright('cdi'), hsi = await bright('hsi');
    expect([cdi(55, -100), cdi(-55, -100)], [true, false], reason: 'the course is to the right');
    expect([cdi(-95, 55), cdi(-95, -55)], [true, false], reason: 'the glide path is below');
    expect([hsi(36, -45), hsi(-36, -45)], [true, false], reason: 'HSI: the course is to the right');
    expect([hsi(-94, 25), hsi(-94, -25)], [true, false], reason: 'HSI: the glide path is below');
    final off = await bright('hsi', {'nav1HasNav': 0});
    expect([off(36, -45), off(-94, 25)], [false, false], reason: 'HSI with a red flag: no deviation bar, no glide path');
  });

  test('a course moves the short way round, through north', () {
    var now = 0;
    final v = GaugeValues(clock: () => now)..setVars(['gpsObs']);
    v.push([350]);
    now = 100;
    v.push([10]);
    now = 150; // half way between the two
    expect(v.peek('gpsObs') % 360, closeTo(0, 0.01));
  });
}
