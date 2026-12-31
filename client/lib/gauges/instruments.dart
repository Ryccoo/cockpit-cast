// KEEP IN SYNC with the layout editor's browser copy: host/public/gauges.js (same design and maths).
// The gauge library. Each type is a painter working in a 400 x 400 space (see gauge_base.dart).
// Types (layout "type" field): asi, attitude, altimeter, turn, heading, vsi, dial, cdi, hsi, adf, clock.
// Values come from GaugeValues by the keys in host/src/simvars.mjs.
// Parts that only turn or slide are drawn once as sprites (GaugePainter.sprite) and then placed.

import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

import 'gauge_base.dart';
import 'gauge_values.dart';

GaugePainter? makeGauge(String type, GaugeValues v, Map<String, dynamic> o, Listenable repaint) {
  switch (type) {
    case 'asi':
      return AirspeedGauge(v, o, repaint);
    case 'attitude':
      return AttitudeGauge(v, o, repaint);
    case 'altimeter':
      return o['style'] == 'drum' ? DrumAltimeterGauge(v, o, repaint) : AltimeterGauge(v, o, repaint);
    case 'turn':
      return TurnCoordinatorGauge(v, o, repaint);
    case 'heading':
      return HeadingGauge(v, o, repaint);
    case 'vsi':
      return VsiGauge(v, o, repaint);
    case 'dial':
      return DialGauge(v, o, repaint);
    case 'cdi':
      return CdiGauge(v, o, repaint);
    case 'hsi':
      return HsiGauge(v, o, repaint);
    case 'adf':
      return AdfGauge(v, o, repaint);
    case 'clock':
      return ClockGauge(v, o, repaint);
  }
  return null;
}

const double _deg = math.pi / 180;

String _compassLabel(int d) => switch (d) { 0 => 'N', 90 => 'E', 180 => 'S', 270 => 'W', _ => '${d ~/ 10}' };

double _round5(double v) => (v / 5).round() * 5.0;

// ---------------- airspeed ----------------
// Arcs come from the sim: white Vs0..Vfe, green Vs1..Vno, yellow Vno..Vne, red line at Vne.
// Vs0, Vs1, Vne: SimVars. Vfe, Vno: host aircraft profile, else estimated (marked "EST").
// Options override any of them: white [a,b], green [a,b], yellow [a,b], vne, max.
class AirspeedGauge extends GaugePainter {
  AirspeedGauge(super.values, super.options, super.repaint);

  late double _max;
  late double _low; // first labelled speed; below it the scale is compressed

  ({double vs0, double vs1, double vfe, double vno, double vne, bool estimated}) speeds() {
    final vs0 = values.get('vs0'), vs1 = values.get('vs1'), vne = values.get('vne');
    var estimated = false;
    var vfe = values.get('vfe');
    if (vfe <= 0 && vs0 > 0) {
      vfe = _round5(vs0 * 2.1);
      estimated = true;
    }
    var vno = values.get('vno');
    if (vno <= 0 && vne > 0) {
      vno = _round5(vne / 1.25);
      estimated = true;
    }
    return (vs0: vs0, vs1: vs1, vfe: vfe, vno: vno, vne: vne, estimated: estimated);
  }

  @override
  String faceKey() {
    final s = speeds();
    return '${s.vs0.round()},${s.vs1.round()},${s.vfe.round()},${s.vno.round()},${s.vne.round()}';
  }

  // 0 at the top; [_low] a little clockwise of it; linear from there to [_max] over most of the dial.
  double a(double v) {
    if (v <= _low) return (-90 + (v / _low).clamp(0.0, 1.0) * 28) * _deg;
    return (-62 + ((v - _low) / (_max - _low)).clamp(0.0, 1.02) * 300) * _deg;
  }

  void _scale() {
    final vne = range('green') != null ? opt('vne', values.get('vne')) : values.get('vne');
    _max = opt('max', vne > 0 ? math.max(160, ((vne * 1.18) / 20).ceil() * 20.0) : 200);
    _low = opt('low', _max > 260 ? 60 : 40);
  }

  @override
  void drawFace(Canvas c) {
    _scale();
    final s = speeds();
    final white = range('white') ?? (s.vs0 > 0 && s.vfe > 0 ? [s.vs0, s.vfe] : null);
    final green = range('green') ?? (s.vs1 > 0 && s.vno > 0 ? [s.vs1, s.vno] : null);
    final yellow = range('yellow') ?? (s.vno > 0 && s.vne > 0 ? [s.vno, s.vne] : null);
    final vne = options['vne'] != null ? opt('vne', 0) : s.vne;
    if (white != null) drawArc(c, 150, a(white[0]), a(white[1]), 10, kWhite);
    if (green != null) drawArc(c, 164, a(green[0]), a(green[1]), 15, kGreen);
    if (yellow != null) drawArc(c, 164, a(yellow[0]), a(yellow[1]), 15, kYellow);
    if (vne > 0) drawTick(c, a(vne), 146, 184, 6, kRed);
    final major = _max > 260 ? 20.0 : 10.0;
    for (var v = _low; v <= _max + 0.1; v += major / 2) {
      final isMajor = (v - _low) % major == 0;
      drawTick(c, a(v), isMajor ? 158 : 170, 184, isMajor ? 4.5 : 2.5);
    }
    for (var v = _low; v <= _max + 0.1; v += major * 2) {
      drawText(c, v.round().toString(), polar(124, a(v)), 30);
    }
    drawText(c, 'AIRSPEED', const Offset(0, -62), 19, spacing: 1);
    drawText(c, 'KNOTS', const Offset(0, 60), 19, spacing: 1);
    if (s.estimated && range('white') == null) drawText(c, 'EST', const Offset(0, 92), 13, color: kGrey);
  }

  @override
  void drawDynamic(Canvas c) {
    _scale();
    drawNeedle(c, a(math.max(0, values.get('ias'))), 168);
  }
}

// ---------------- attitude ----------------
// Like a real gyro horizon: the bank scale ring turns with the horizon card, a fixed orange index at
// the top reads it, and the orange miniature aircraft is fixed.
class AttitudeGauge extends GaugePainter {
  AttitudeGauge(super.values, super.options, super.repaint);

  static const double pxPerDeg = 5.2;
  static const double ringR = 150; // inner edge of the bank ring
  static const Color sky = Color(0xFF2F78C8), skyDark = Color(0xFF1F5A9C);
  static const Color ground = Color(0xFF6E4320), groundDark = Color(0xFF4E2F16);

  @override
  void drawFace(Canvas c) {}

  @override
  void drawDynamic(Canvas c) {
    // The sim reports nose-up pitch and right bank as negative numbers.
    final pitchUp = -values.get('pitch');
    final rollRight = -values.get('bank');
    c.save();
    c.rotate(-rollRight * _deg);
    sprite(c, 'ring', Rect.fromCircle(center: Offset.zero, radius: kFaceR + 2), _ring);
    // Inner pitch card, moving with pitch: its image fills the inner circle (a shader, so no clip).
    final img = spriteImage('card', _card, _pitchCard);
    final k = 1 / pxPerUnit, dy = pitchUp.clamp(-30.0, 30.0) * pxPerDeg;
    c.drawCircle(Offset.zero, ringR, Paint()
      ..shader = ImageShader(img, TileMode.clamp, TileMode.clamp,
          Float64List.fromList([k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1, 0, _card.left, _card.top + dy, 0, 1]), filterQuality: FilterQuality.low));
    c.restore();
  }

  // The pitch card around the inner circle at any pitch shown (+-30 degrees).
  static const Rect _card = Rect.fromLTRB(-ringR - 4, -ringR - 30 * pxPerDeg - 4, ringR + 4, ringR + 30 * pxPerDeg + 4);

  // Outer bank ring: sky over ground, turning with the horizon.
  void _ring(Canvas c) {
    c.drawArc(Rect.fromCircle(center: Offset.zero, radius: kFaceR), math.pi, math.pi, true, Paint()..color = skyDark);
    c.drawArc(Rect.fromCircle(center: Offset.zero, radius: kFaceR), 0, math.pi, true, Paint()..color = groundDark);
    for (final b in const [-60, -30, -20, -10, 10, 20, 30, 60]) {
      final big = b.abs() == 30 || b.abs() == 60;
      drawTick(c, (-90 + b) * _deg, ringR + 4, big ? 184 : 172, big ? 5 : 3);
    }
    for (final b in const [-45, 45]) {
      final p = polar(176, (-90 + b) * _deg);
      c.save();
      c.translate(p.dx, p.dy);
      c.rotate(b * _deg);
      c.drawPath(Path()
        ..moveTo(0, 8)
        ..lineTo(-7, -6)
        ..lineTo(7, -6)
        ..close(), Paint()..color = kWhite);
      c.restore();
    }
    // Zero index (sky pointer) on the ring.
    c.drawPath(Path()
      ..moveTo(0, -ringR - 4)
      ..lineTo(-12, -180)
      ..lineTo(12, -180)
      ..close(), Paint()..color = kWhite);
  }

  void _pitchCard(Canvas c) {
    c.drawRect(const Rect.fromLTRB(-400, -600, 400, 0), Paint()
      ..shader = ui.Gradient.linear(const Offset(0, -160), Offset.zero, const [skyDark, sky]));
    c.drawRect(const Rect.fromLTRB(-400, 0, 400, 600), Paint()
      ..shader = ui.Gradient.linear(Offset.zero, const Offset(0, 160), const [ground, groundDark]));
    c.drawLine(const Offset(-400, 0), const Offset(400, 0), Paint()
      ..color = kWhite
      ..strokeWidth = 3);
    for (var p = -20; p <= 20; p += 5) {
      if (p == 0) continue;
      final y = -p * pxPerDeg;
      final half = p % 10 == 0 ? 46.0 : 20.0;
      c.drawLine(Offset(-half, y), Offset(half, y), Paint()
        ..color = kWhite
        ..strokeWidth = 2.5);
      if (p % 10 == 0) {
        drawText(c, '${p.abs()}', Offset(-half - 18, y), 15);
        drawText(c, '${p.abs()}', Offset(half + 18, y), 15);
      }
    }
  }

  @override
  void drawTop(Canvas c) {
    // Ring edge shadow.
    c.drawCircle(Offset.zero, ringR, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3
      ..color = const Color(0x80000000));
    // Fixed bank index at the top.
    c.drawPath(Path()
      ..moveTo(0, -ringR - 6)
      ..lineTo(-13, -kFaceR + 2)
      ..lineTo(13, -kFaceR + 2)
      ..close(), Paint()..color = kOrange);
    // Fixed miniature aircraft.
    final p = Paint()
      ..color = kOrange
      ..strokeWidth = 8
      ..strokeCap = StrokeCap.round;
    void plane(Paint paint, Offset o) {
      c.drawLine(const Offset(-112, 0) + o, const Offset(-44, 0) + o, paint);
      c.drawLine(const Offset(44, 0) + o, const Offset(112, 0) + o, paint);
      c.drawLine(const Offset(-44, 0) + o, const Offset(-18, 18) + o, paint);
      c.drawLine(const Offset(44, 0) + o, const Offset(18, 18) + o, paint);
      c.drawLine(const Offset(-18, 18) + o, const Offset(18, 18) + o, paint);
    }
    softShadow(c, 3, (paint) => plane(paint, const Offset(3, 4)), stroke: 9);
    plane(p, Offset.zero);
    c.drawCircle(Offset.zero, 6, Paint()..color = kOrange);
    // Lower case of the instrument (fixed), as on real gyro horizons.
    final lower = Path()
      ..addArc(Rect.fromCircle(center: Offset.zero, radius: kFaceR), 35 * _deg, 110 * _deg)
      ..close();
    c.drawPath(lower, Paint()..color = const Color(0xFF151517));
    drawText(c, 'ATTITUDE', const Offset(0, 150), 13, color: kGrey, spacing: 1);
  }
}

// ---------------- altimeter ----------------
class AltimeterGauge extends GaugePainter {
  AltimeterGauge(super.values, super.options, super.repaint);

  double a(double digit) => (-90 + digit * 36) * _deg;

  @override
  void drawFace(Canvas c) {
    for (var i = 0; i < 50; i++) {
      final major = i % 5 == 0;
      drawTick(c, (-90 + i * 7.2) * _deg, major ? 158 : 171, 184, major ? 4.5 : 2.5);
    }
    for (var d = 0; d < 10; d++) {
      drawText(c, '$d', polar(132, a(d.toDouble())), 38);
    }
    drawText(c, 'ALT', const Offset(0, -64), 19, spacing: 1);
    drawText(c, '100 FEET', const Offset(0, -40), 13, color: kGrey, spacing: 1);
    drawText(c, 'IN HG', const Offset(100, -32), 11, color: kGrey);
    // Kollsman window
    c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(62, -18, 80, 36), const Radius.circular(4)), Paint()..color = const Color(0xFF000000));
  }

  @override
  void drawDynamic(Canvas c) {
    final alt = values.get('alt');
    final baro = values.get('baro', 29.92).toStringAsFixed(2);
    sprite(c, 'kollsman', const Rect.fromLTWH(64, -16, 76, 32), tag: baro, (c) {
      c.clipRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(64, -16, 76, 32), const Radius.circular(3)));
      c.drawRect(const Rect.fromLTWH(64, -16, 76, 32), Paint()..color = const Color(0xFFE9E6DC));
      drawText(c, baro, const Offset(102, 0), 21, color: const Color(0xFF111111));
    });
    // 10,000 ft: thin pointer with a triangle at the rim
    c.save();
    c.rotate(a(alt / 10000));
    sprite(c, 'pointer10k', const Rect.fromLTRB(-2, -13, 186, 13), (c) {
      c.drawLine(Offset.zero, const Offset(170, 0), Paint()
        ..color = kNeedle
        ..strokeWidth = 3);
      c.drawPath(Path()
        ..moveTo(184, 0)
        ..lineTo(162, -11)
        ..lineTo(162, 11)
        ..close(), Paint()..color = kNeedle);
    });
    c.restore();
    drawNeedle(c, a((alt % 10000) / 1000), 100, width: 20, tail: 16, hub: false); // 1,000 ft
    drawNeedle(c, a((alt % 1000) / 100), 166, width: 11, tail: 30); // 100 ft
  }
}

/// Where the reels of a counter stand for this height: ten thousands, thousands and hundreds of feet (which digit), and
/// the last reel (which of 00 20 40 60 80), which turns all the time. The others turn with its last 20 feet.
List<double> altimeterReels(double alt) {
  final v = alt.abs(), last = (v % 100) / 20, hundreds = v ~/ 100;
  double digit(int n) => hundreds ~/ n % 10 + (hundreds % n == n - 1 ? math.max(0.0, last - 4) : 0);
  return [digit(100), digit(10), digit(1), last];
}

/// The altimeter of jets (option style: drum): a counter, and one needle for the hundreds of feet.
class DrumAltimeterGauge extends GaugePainter {
  DrumAltimeterGauge(super.values, super.options, super.repaint);

  static const window = Rect.fromLTWH(-108, -94, 216, 80);

  @override
  void drawFace(Canvas c) {
    for (var i = 0; i < 50; i++) {
      final major = i % 5 == 0;
      drawTick(c, (-90 + i * 7.2) * _deg, major ? 162 : 171, 184, major ? 4.5 : 2.5);
    }
    for (var d = 0; d < 10; d++) {
      drawText(c, '$d', polar(141, (-90 + d * 36) * _deg), 30);
    }
    drawText(c, 'ALT', const Offset(0, 24), 22);
    drawText(c, 'MB', const Offset(-73, 48), 12, color: kGrey);
    drawText(c, 'IN HG', const Offset(73, 48), 12, color: kGrey);
    c.drawRect(window, Paint()..color = const Color(0xFF050506));
  }

  @override
  void drawDynamic(Canvas c) {
    final alt = values.get('alt'), baro = values.get('baro', 29.92);
    for (final (x, s) in [(-73.0, '${(baro * 33.8639).round()}'), (73.0, baro.toStringAsFixed(2))]) {
      final box = Rect.fromLTWH(x - 38, 58, 76, 30);
      sprite(c, 'baro$x', box, tag: s, (c) {
        c.drawRRect(RRect.fromRectAndRadius(box, const Radius.circular(3)), Paint()..color = const Color(0xFF000000));
        drawText(c, s, Offset(x, 74), 23);
      });
    }
    void digit(Canvas c, int i) => drawText(c, '${i % 10}', Offset.zero, 60);
    final [tenThousands, thousands, hundreds, last] = altimeterReels(alt);
    if (alt.round() < 0) {
      drawText(c, 'NEG', Offset(-84, window.center.dy), 20);
    } else {
      _reel(c, 'tenThousands', -84, 46, tenThousands, 10, 52, (c, i) => i % 10 == 0 ? _stripes(c) : digit(c, i)); // (below 10,000 feet: no digit)
    }
    _reel(c, 'digits', -37, 46, thousands, 10, 52, digit);
    _reel(c, 'digits', 10, 46, hundreds, 10, 52, digit);
    _reel(c, 'last', 71, 74, last, 5, 40, (c, i) => drawText(c, i % 5 == 0 ? '00' : '${i % 5 * 2}0', Offset.zero, 46));
    sprite(c, 'window', window.inflate(2), (c) {
      c.drawRect(window, Paint()..shader = ui.Gradient.linear(window.topCenter, window.bottomCenter, const [Color(0xBF000000), Color(0x00000000), Color(0x00000000), Color(0xBF000000)], const [0, 0.3, 0.7, 1]));
      for (final x in const [-61.0, -14.0, 33.0]) {
        c.drawRect(Rect.fromLTWH(x - 1, window.top, 2, window.height), Paint()..color = const Color(0xFF2A2B2E));
      }
      c.drawRect(window, Paint()
        ..color = kWhite
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3);
    });
    drawNeedle(c, (-90 + (alt % 1000) * 0.36) * _deg, 170, width: 13, tail: 0, thin: 104, hub: false);
    drawHub(c, 7);
  }

  /// A reel with [count] numbers, [pitch] apart, that shows number [at] (3.5: half way from 3 to 4) in the window; the next
  /// one comes from above. All its numbers are one image, of which the part in the window is shown.
  void _reel(Canvas c, String key, double x, double w, double at, int count, double pitch, void Function(Canvas c, int i) draw) {
    final strip = Rect.fromLTRB(-w / 2, -(count + 1.5) * pitch, w / 2, 1.5 * pitch);
    final image = spriteImage(key, strip, (c) {
      for (var i = -1; i <= count + 1; i++) {
        c.save();
        c.translate(0, -i * pitch);
        draw(c, i);
        c.restore();
      }
    });
    final px = pxPerUnit, top = -at * pitch - window.height / 2 - strip.top;
    c.drawImageRect(image, Rect.fromLTWH(0, top * px, w * px, window.height * px), Rect.fromLTWH(x - w / 2, window.top, w, window.height), Paint()..filterQuality = FilterQuality.low);
  }

  void _stripes(Canvas c) {
    c.save();
    c.clipRect(const Rect.fromLTWH(-19, -23, 38, 46));
    for (var i = -46.0; i <= 46; i += 15) {
      c.drawLine(Offset(i - 30, 30), Offset(i + 30, -30), Paint()
        ..color = kGrey
        ..strokeWidth = 6);
    }
    c.restore();
  }
}

// ---------------- turn coordinator ----------------
class TurnCoordinatorGauge extends GaugePainter {
  TurnCoordinatorGauge(super.values, super.options, super.repaint);

  static const Offset tubeC = Offset(0, -330);
  static const double tubeR = 430;

  @override
  void drawTop(Canvas c) {
    // Reference wires over the tube (and the ball).
    for (final x in const [-19.0, 19.0]) {
      c.drawLine(Offset(x, 84), Offset(x, 120), Paint()
        ..color = const Color(0xFF111111)
        ..strokeWidth = 3);
    }
  }

  @override
  void drawFace(Canvas c) {
    // Standard-rate marks (20 degrees) and wings-level marks.
    for (final m in const [-20.0, 0.0, 20.0]) {
      drawTick(c, (180 + m) * _deg, 148, 180, 7);
      drawTick(c, (-m) * _deg, 148, 180, 7);
    }
    drawText(c, 'L', polar(128, 160 * _deg) + const Offset(0, 14), 26);
    drawText(c, 'R', polar(128, 20 * _deg) + const Offset(0, 14), 26);
    drawText(c, 'TURN COORDINATOR', const Offset(0, -118), 16, spacing: 1);
    drawText(c, '2 MIN', const Offset(0, 158), 15, color: kGrey);
    drawText(c, 'D.C. ELEC.', const Offset(0, -92), 11, color: kGrey, spacing: 0.5);
    drawText(c, 'NO PITCH INFORMATION', const Offset(0, 62), 11, color: kGrey, spacing: 0.5);
    // Inclinometer: glass tube with liquid.
    final tube = Path()..addArc(Rect.fromCircle(center: tubeC, radius: tubeR), 76 * _deg, 28 * _deg);
    c.drawPath(tube, Paint()
      ..color = const Color(0xFF050505)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 40
      ..strokeCap = StrokeCap.round);
    c.drawPath(tube, Paint()
      ..shader = ui.Gradient.linear(const Offset(0, 80), const Offset(0, 122), const [Color(0xFFDCE3D2), Color(0xFF9EA693)])
      ..style = PaintingStyle.stroke
      ..strokeWidth = 32
      ..strokeCap = StrokeCap.round);
  }

  @override
  void drawDynamic(Canvas c) {
    var ball = values.get('ball');
    if (ball.abs() > 1.5) ball /= 127; // some aircraft report -127..127
    final ballAng = (90 - ball.clamp(-1.0, 1.0) * 12) * _deg;
    final bp = tubeC + polar(tubeR, ballAng);
    c.save();
    c.translate(bp.dx, bp.dy);
    sprite(c, 'ball', Rect.fromCircle(center: Offset.zero, radius: 17), (c) => c.drawCircle(Offset.zero, 15, Paint()
      ..shader = ui.Gradient.radial(const Offset(-4, -4), 16, const [Color(0xFF555555), Color(0xFF050505)])));
    c.restore();
    // Miniature aircraft (rear view): 3 deg/s (standard rate) tilts it to the 20-degree mark.
    final tilt = (values.get('turnRate') / 3 * 20).clamp(-35.0, 35.0);
    c.save();
    c.rotate(tilt * _deg);
    sprite(c, 'plane', const Rect.fromLTRB(-142, -42, 146, 34), (c) {
      void plane(Paint paint, Offset o) {
        c.drawRRect(RRect.fromRectAndRadius(Rect.fromCenter(center: o, width: 268, height: 12), const Radius.circular(6)), paint);
        c.drawRRect(RRect.fromRectAndRadius(Rect.fromCenter(center: const Offset(0, -18) + o, width: 9, height: 36), const Radius.circular(4)), paint);
        c.drawRRect(RRect.fromRectAndRadius(Rect.fromCenter(center: const Offset(0, -6) + o, width: 70, height: 8), const Radius.circular(4)), paint);
        c.drawCircle(o, 20, paint);
      }

      softShadow(c, 3, (paint) => plane(paint, const Offset(4, 5)));
      plane(Paint()..color = kWhite, Offset.zero);
    });
    c.restore();
    // OFF flag only when we know the power is off (battery master off); bus voltage SimVars are not
    // reliable across aircraft.
    if (values.live && values.knows('battMaster') && values.get('battMaster') < 0.5) {
      c.drawRect(const Rect.fromLTWH(60, 30, 56, 26), Paint()..color = kRed);
      drawText(c, 'OFF', const Offset(88, 43), 16, color: kWhite);
    }
  }
}

// ---------------- heading indicator ----------------
class HeadingGauge extends GaugePainter {
  HeadingGauge(super.values, super.options, super.repaint);

  @override
  void drawFace(Canvas c) {}

  @override
  void drawDynamic(Canvas c) {
    final hdg = values.get('hdg');
    c.save();
    c.rotate(-hdg * _deg);
    sprite(c, 'card', Rect.fromCircle(center: Offset.zero, radius: 184), (c) {
      for (var d = 0; d < 360; d += 5) {
        final major = d % 10 == 0;
        drawTick(c, (d - 90) * _deg, major ? 152 : 166, 180, major ? 4.5 : 2.5);
      }
      for (var d = 0; d < 360; d += 30) {
        c.save();
        c.rotate(d * _deg);
        drawText(c, _compassLabel(d), const Offset(0, -124), d % 90 == 0 ? 38 : 30);
        c.restore();
      }
    });
    // Heading bug on the card edge.
    c.save();
    c.rotate(values.get('hdgBug') * _deg);
    sprite(c, 'bug', const Rect.fromLTRB(-20, -186, 20, -164), (c) => c.drawPath(Path()
      ..moveTo(-18, -184)
      ..lineTo(18, -184)
      ..lineTo(18, -166)
      ..lineTo(8, -166)
      ..lineTo(0, -174)
      ..lineTo(-8, -166)
      ..lineTo(-18, -166)
      ..close(), Paint()..color = kOrange));
    c.restore();
    c.restore();
  }

  @override
  void drawTop(Canvas c) {
    // Fixed 45-degree marks and lubber line on the bezel.
    for (var m = 45; m < 360; m += 45) {
      if (m == 180) continue;
      c.save();
      c.rotate(m * _deg);
      c.drawPath(Path()
        ..moveTo(0, -170)
        ..lineTo(-7, -184)
        ..lineTo(7, -184)
        ..close(), Paint()..color = kWhite);
      c.restore();
    }
    c.drawPath(Path()
      ..moveTo(0, -150)
      ..lineTo(-12, -184)
      ..lineTo(12, -184)
      ..close(), Paint()..color = kOrange);
    // Fixed aircraft symbol.
    final p = Paint()
      ..color = kOrange
      ..strokeWidth = 9
      ..strokeCap = StrokeCap.round;
    c.drawLine(const Offset(0, -64), const Offset(0, 62), p);
    c.drawLine(const Offset(-62, -6), const Offset(62, -6), p);
    c.drawLine(const Offset(-24, 50), const Offset(24, 50), p..strokeWidth = 7);
  }
}

// ---------------- vertical speed ----------------
class VsiGauge extends GaugePainter {
  VsiGauge(super.values, super.options, super.repaint);

  double get max => opt('max', 2000);
  // 0 at 9 o'clock; +max clockwise to about 3 o'clock, -max counter-clockwise.
  double a(double v) => (180 + (v / max).clamp(-1.02, 1.02) * 170) * _deg;

  @override
  void drawFace(Canvas c) {
    final step = max / 20;
    for (var i = -20; i <= 20; i++) {
      final major = i % 5 == 0;
      drawTick(c, a(i * step), major ? 156 : 170, 184, major ? 4.5 : 2.5);
    }
    for (var i = -4; i <= 4; i++) {
      if (i == 0) continue;
      final v = i * max / 4;
      drawText(c, '${(v.abs() / 100).round()}', polar(128, a(v)), 32);
    }
    drawText(c, '0', polar(128, a(0)), 32);
    drawText(c, 'UP', const Offset(-58, -56), 18);
    drawText(c, 'DOWN', const Offset(-58, 56), 18);
    drawText(c, 'VERTICAL SPEED', const Offset(28, -20), 13, color: kGrey, spacing: 0.5);
    drawText(c, '100 FEET PER MINUTE', const Offset(28, 20), 11, color: kGrey);
  }

  @override
  void drawDynamic(Canvas c) => drawNeedle(c, a(values.get('vs')), 170);
}

// ---------------- generic dial (engine gauges and anything else) ----------------
// options: var, label, sublabel, min, max, majorStep, minorStep, labelScale, decimals, arcs[{from,to,color}],
//          redlineVar (draw a red line at that value from the sim, e.g. maxRpm), showValue (default true)
class DialGauge extends GaugePainter {
  DialGauge(super.values, super.options, super.repaint);

  static const double start = 150, sweep = 240;
  double get min => opt('min', 0);
  double get max => opt('max', 100);
  double a(double v) => dialAngle(v, min, max, start, sweep);

  double get redline {
    final k = options['redlineVar'];
    return k is String ? values.get(k) : 0;
  }

  @override
  String faceKey() => '${redline.round()}';

  @override
  void drawFace(Canvas c) {
    final arcs = options['arcs'];
    if (arcs is List) {
      for (final arc in arcs) {
        if (arc is! Map) continue;
        final from = (arc['from'] as num?)?.toDouble() ?? min, to = (arc['to'] as num?)?.toDouble() ?? max;
        drawArc(c, 164, a(from), a(to), 17, namedColor(arc['color'] as String?));
      }
    }
    if (redline > 0) drawTick(c, a(redline), 146, 184, 7, kRed);
    final major = opt('majorStep', (max - min) / 5), minor = opt('minorStep', 0);
    // At most 400 marks and 100 numbers: more are only a black ring, and take for ever.
    if (minor > 0 && (max - min) / minor <= 400) {
      for (var v = min; v <= max + 1e-6; v += minor) {
        drawTick(c, a(v), 170, 184, 2.5);
      }
    }
    final scale = opt('labelScale', 1);
    final labelDecimals = (major * scale) % 1 == 0 ? 0 : 1;
    if (major > 0 && (max - min) / major <= 100) {
      for (var v = min; v <= max + 1e-6; v += major) {
        drawTick(c, a(v), 152, 184, 5);
        drawText(c, fmtNum(v * scale, labelDecimals), polar(120, a(v)), 30);
      }
    }
    drawText(c, optS('label', ''), const Offset(0, -66), 26, spacing: 0.5);
    drawText(c, optS('sublabel', ''), const Offset(0, -38), 20, color: kGrey);
  }

  @override
  void drawDynamic(Canvas c) {
    final v = values.get(optS('var', ''));
    if (options['showValue'] != false) {
      c.drawRRect(RRect.fromRectAndRadius(Rect.fromCenter(center: const Offset(0, 102), width: 120, height: 44), const Radius.circular(5)),
          Paint()..color = const Color(0xFF050506));
      drawText(c, fmtNum(v, (options['decimals'] as num?)?.toInt() ?? 0), const Offset(0, 102), 32, color: const Color(0xFFE8E2D0));
    }
    drawNeedle(c, a(v), 170);
  }
}

/// What a VOR indicator and an HSI show: a NAV radio or the GPS.
mixin NavSource on GaugePainter {
  /// Whose course and needle: 'nav1', 'nav2' or 'gps', the first part of the names of its values. Option source: 'gps', or
  /// 'auto': what the cockpit's CDI shows; without it the radio of option nav.
  String navSource() {
    final source = options['source'];
    if (source == 'gps' || (source == 'auto' && values.flag('gpsDrives'))) return 'gps';
    return 'nav${source == 'auto' ? (values.get('navSelected').round() == 2 ? 2 : 1) : opt('nav', 1).round()}';
  }

  /// 1: to, 2: from, 0: no signal or no route (the red flag).
  int toFrom(String src) => values.flag('${src}HasNav') ? values.get('${src}ToFrom').round() : 0;

  /// A needle's place, from -1 to 1 (the sim says -127 to 127). Above 0: the course is to the right, the glide path is below.
  double deviation(String key) => (values.get(key) / 127).clamp(-1.0, 1.0);
}

// ---------------- VOR / ILS (CDI) ----------------
// options: nav (1 or 2), source ('gps', 'auto'; see NavSource)
class CdiGauge extends GaugePainter with NavSource {
  CdiGauge(super.values, super.options, super.repaint);

  @override
  void drawFace(Canvas c) {
    final dot = Paint()
      ..color = kWhite
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.5;
    for (var i = -5; i <= 5; i++) {
      if (i == 0) continue;
      c.drawCircle(Offset(i * 22.0, 0), 5, dot);
      c.drawCircle(Offset(0, i * 22.0), 5, dot);
    }
    c.drawCircle(Offset.zero, 24, dot..strokeWidth = 3);
  }

  @override
  void drawDynamic(Canvas c) {
    final src = navSource();
    c.save();
    c.rotate(-values.get('${src}Obs') * _deg);
    sprite(c, 'card', Rect.fromCircle(center: Offset.zero, radius: 184), (c) {
      for (var d = 0; d < 360; d += 5) {
        final major = d % 10 == 0;
        drawTick(c, (d - 90) * _deg, major ? 158 : 168, 182, major ? 4 : 2.5);
      }
      for (var d = 0; d < 360; d += 30) {
        c.save();
        c.rotate(d * _deg);
        drawText(c, _compassLabel(d), const Offset(0, -136), 26);
        c.restore();
      }
    });
    c.restore();
    drawText(c, src == 'gps' ? 'GPS' : 'VOR ${src.substring(3)}', const Offset(-84, -84), 17, color: kGrey);

    // Deviation needle: full scale is 5 dots.
    final dev = deviation('${src}Cdi') * 110;
    final needle = Paint()
      ..color = kWhite
      ..strokeWidth = 7
      ..strokeCap = StrokeCap.round;
    c.drawLine(Offset(dev + 3, -116), Offset(dev + 3, 124), Paint()
      ..color = const Color(0x55000000)
      ..strokeWidth = 7);
    c.drawLine(Offset(dev, -120), Offset(dev, 120), needle);
    if (values.flag('${src}HasGs')) {
      final gs = deviation('${src}Gsi') * 110;
      c.drawLine(Offset(-120, gs), Offset(120, gs), needle);
    }
    final flag = toFrom(src);
    sprite(c, 'flag', const Rect.fromLTRB(40, 36, 114, 100), tag: flag, (c) {
      if (flag == 0) {
        c.save();
        c.clipRect(const Rect.fromLTWH(44, 40, 66, 32));
        c.drawRect(const Rect.fromLTWH(44, 40, 66, 32), Paint()..color = kRed);
        for (var x = 30.0; x < 130; x += 14) {
          c.drawLine(Offset(x, 40), Offset(x + 20, 72), Paint()
            ..color = kWhite
            ..strokeWidth = 5);
        }
        c.restore();
        drawText(c, 'NAV', const Offset(77, 88), 16, color: kRed);
      } else {
        final up = flag == 1;
        c.drawPath(Path()
          ..moveTo(77, up ? 40 : 72)
          ..lineTo(56, up ? 70 : 42)
          ..lineTo(98, up ? 70 : 42)
          ..close(), Paint()..color = kWhite);
        drawText(c, up ? 'TO' : 'FR', const Offset(77, 88), 16);
      }
    });
  }

  @override
  void drawTop(Canvas c) {
    // OBS index at the top and reciprocal at the bottom.
    c.drawPath(Path()
      ..moveTo(0, -156)
      ..lineTo(-12, -182)
      ..lineTo(12, -182)
      ..close(), Paint()..color = kWhite);
    c.drawPath(Path()
      ..moveTo(0, 158)
      ..lineTo(-9, 180)
      ..lineTo(9, 180)
      ..close(), Paint()..color = kWhite);
  }
}

// ---------------- HSI ----------------
// The compass card turns with the heading, and on it the course pointer: its middle part is the deviation bar. In the
// colour of the source, as on a glass display: magenta for the GPS, green for a radio.
class HsiGauge extends GaugePainter with NavSource {
  HsiGauge(super.values, super.options, super.repaint);

  @override
  void drawFace(Canvas c) {}

  Path _shape(List<Offset> points) => Path()..addPolygon(points, true);

  @override
  void drawDynamic(Canvas c) {
    final src = navSource(), flag = toFrom(src), color = src == 'gps' ? kMagenta : kGreen;
    final fill = Paint()..color = color;
    c.save();
    c.rotate(-values.get('hdg') * _deg);
    sprite(c, 'card', Rect.fromCircle(center: Offset.zero, radius: 184), (c) {
      for (var d = 0; d < 360; d += 5) {
        final major = d % 10 == 0;
        drawTick(c, (d - 90) * _deg, major ? 158 : 168, 182, major ? 4 : 2.5);
      }
      for (var d = 0; d < 360; d += 30) {
        c.save();
        c.rotate(d * _deg);
        drawText(c, _compassLabel(d), const Offset(0, -138), d % 90 == 0 ? 30 : 24);
        c.restore();
      }
    });
    c.save();
    c.rotate(values.get('hdgBug') * _deg);
    sprite(c, 'bug', const Rect.fromLTRB(-20, -186, 20, -164), (c) => c.drawPath(_shape(const [
      Offset(-18, -184), Offset(18, -184), Offset(18, -166), Offset(8, -166), Offset(0, -174), Offset(-8, -166), Offset(-18, -166),
    ]), Paint()..color = kOrange));
    c.restore();

    // The course pointer with the dots for the deviation bar.
    c.rotate(values.get('${src}Obs') * _deg);
    sprite(c, 'pointer', const Rect.fromLTRB(-80, -124, 80, 122), tag: color, (c) {
      final dot = Paint()
        ..color = kWhite
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.5;
      for (final x in const [-72.0, -36.0, 36.0, 72.0]) {
        c.drawCircle(Offset(x, 0), 5, dot);
      }
      c.drawPath(_shape(const [
        Offset(0, -122), Offset(-14, -94), Offset(-4, -94), Offset(-4, -64), Offset(4, -64), Offset(4, -94), Offset(14, -94),
      ]), fill);
      c.drawRect(const Rect.fromLTWH(-4, 64, 8, 56), fill);
    });
    if (flag != 0) {
      c.drawRect(Rect.fromLTWH(deviation('${src}Cdi') * 72 - 4, -58, 8, 116), fill);
      final s = flag == 1 ? -1.0 : 1.0; // towards the pointer's head, or its tail
      c.drawPath(_shape([Offset(0, 54 * s), Offset(-13, 32 * s), Offset(13, 32 * s)]), Paint()..color = kWhite);
    }
    c.restore();

    if (flag != 0 && values.flag('${src}HasGs')) {
      sprite(c, 'glide', const Rect.fromLTRB(-108, -62, -80, 62), (c) {
        c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(-106, -60, 24, 120), const Radius.circular(5)), Paint()..color = _box);
        final dot = Paint()
          ..color = kWhite
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2;
        for (final y in const [-50.0, -25.0, 25.0, 50.0]) {
          c.drawCircle(Offset(-94, y), 3.5, dot);
        }
        c.drawLine(const Offset(-103, 0), const Offset(-85, 0), Paint()
          ..color = kWhite
          ..strokeWidth = 2.5);
      });
      final gs = deviation('${src}Gsi') * 50;
      c.drawPath(_shape([Offset(-85, gs), Offset(-94, gs - 9), Offset(-103, gs), Offset(-94, gs + 9)]), fill);
    }
    final name = src == 'gps' ? 'GPS' : 'NAV ${src.substring(3)}';
    sprite(c, 'source', const Rect.fromLTRB(24, 50, 88, 80), tag: '$name $flag', (c) {
      c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(26, 52, 60, 26), const Radius.circular(5)), Paint()..color = flag == 0 ? kRed : _box);
      drawText(c, name, const Offset(56, 65), 17, color: flag == 0 ? kWhite : color);
    });
  }

  static const _box = Color(0xFF0D0D0F);

  @override
  void drawTop(Canvas c) {
    c.drawPath(_shape(const [Offset(0, -154), Offset(-11, -184), Offset(11, -184)]), Paint()..color = kOrange); // the heading is read here
    final aircraft = Paint()
      ..color = kOrange
      ..strokeWidth = 6
      ..strokeCap = StrokeCap.round;
    c.drawLine(const Offset(0, -26), const Offset(0, 26), aircraft);
    c.drawLine(const Offset(-26, -4), const Offset(26, -4), aircraft);
    c.drawLine(const Offset(-11, 21), const Offset(11, 21), aircraft);
  }
}

// ---------------- ADF ----------------
class AdfGauge extends GaugePainter {
  AdfGauge(super.values, super.options, super.repaint);

  @override
  void drawFace(Canvas c) {}

  @override
  void drawDynamic(Canvas c) {
    final card = values.get('adfCard');
    c.save();
    c.rotate(-card * _deg);
    sprite(c, 'card', Rect.fromCircle(center: Offset.zero, radius: 184), (c) {
      for (var d = 0; d < 360; d += 5) {
        final major = d % 10 == 0;
        drawTick(c, (d - 90) * _deg, major ? 158 : 168, 182, major ? 4 : 2.5);
      }
      for (var d = 0; d < 360; d += 30) {
        c.save();
        c.rotate(d * _deg);
        drawText(c, _compassLabel(d), const Offset(0, -134), 28);
        c.restore();
      }
    });
    c.restore();
    drawText(c, 'ADF', const Offset(0, -72), 17, color: kGrey, spacing: 1);
    // Needle: relative bearing to the station; parks at 90 degrees without a signal.
    final hasSignal = values.get('adfSignal') > 0;
    final rel = hasSignal ? values.get('adfRadial') : 90.0;
    drawNeedle(c, (rel - 90) * _deg, 166, width: 14, tail: 150, color: kYellow);
  }

  @override
  void drawTop(Canvas c) {
    for (var m = 45; m < 360; m += 45) {
      c.save();
      c.rotate(m * _deg);
      c.drawPath(Path()
        ..moveTo(0, -172)
        ..lineTo(-6, -184)
        ..lineTo(6, -184)
        ..close(), Paint()..color = kWhite);
      c.restore();
    }
    c.drawPath(Path()
      ..moveTo(0, -152)
      ..lineTo(-11, -184)
      ..lineTo(11, -184)
      ..close(), Paint()..color = kOrange);
    final w = Paint()
      ..color = kOrange
      ..strokeWidth = 7
      ..strokeCap = StrokeCap.round;
    c.drawLine(const Offset(0, -44), const Offset(0, 44), w);
    c.drawLine(const Offset(-44, -4), const Offset(44, -4), w);
    c.drawLine(const Offset(-16, 36), const Offset(16, 36), w..strokeWidth = 5);
  }
}

// ---------------- clock ----------------
// options: zone ("local" or "zulu")
class ClockGauge extends GaugePainter {
  ClockGauge(super.values, super.options, super.repaint);

  @override
  void drawFace(Canvas c) {
    for (var i = 0; i < 60; i++) {
      final major = i % 5 == 0;
      drawTick(c, (-90 + i * 6) * _deg, major ? 158 : 172, 184, major ? 5 : 2.5);
    }
    for (var h = 1; h <= 12; h++) {
      drawText(c, '$h', polar(130, (-90 + h * 30) * _deg), 34);
    }
    drawText(c, optS('zone', 'local') == 'zulu' ? 'UTC' : 'LOCAL', const Offset(0, 62), 17, color: kGrey, spacing: 1);
  }

  @override
  void drawDynamic(Canvas c) {
    final secs = values.get(optS('zone', 'local') == 'zulu' ? 'zuluTime' : 'localTime');
    final h = (secs / 3600) % 12, m = (secs / 60) % 60, s = secs % 60;
    drawNeedle(c, (-90 + h * 30) * _deg, 96, width: 16, tail: 18, hub: false);
    drawNeedle(c, (-90 + m * 6) * _deg, 152, width: 11, tail: 22, hub: false);
    c.save();
    c.rotate((-90 + s.floorToDouble() * 6) * _deg);
    c.drawLine(const Offset(-32, 0), const Offset(172, 0), Paint()
      ..color = kRed
      ..strokeWidth = 3);
    c.restore();
    drawHub(c, 10);
  }
}
