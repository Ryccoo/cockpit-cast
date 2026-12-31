// Base for all gauges: each gauge draws in a 400 x 400 space centred on (0,0), scaled to fit its box.
// Look: square dark backing plate with corner screws, metal bezel ring, matte face (radius kFaceR),
// glass reflection on top. The static face and the fixed parts over the moving ones (drawTop and the
// glass) are drawn once into images (again when [faceKey] changes); moving parts are drawn when the
// gauge is redrawn: only when a value it shows has changed ([stale]). Moving parts that only turn or
// slide (needles, compass cards, the horizon) are drawn once into images too ([sprite]) and then just
// placed, so a redraw is a few image draws instead of many shapes and texts. Shadows are drawn without
// a live blur (a blur costs the GPU an extra pass for every draw), and text layouts are kept between
// frames. Every part stays inside the face circle, so nothing needs clipping to it.

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

import 'gauge_values.dart';

const double kR = 200; // half the gauge box, in gauge units
const double kFaceR = 186; // visible face radius inside the bezel ring

/// Something in a layout that shows values, and is drawn again only when what it shows has changed.
abstract class LivePainter extends CustomPainter {
  LivePainter(Listenable repaint) : super(repaint: repaint);

  /// True when it would look different now than at its last paint (or was never painted).
  bool get stale;

  /// Frees its images (it is no longer shown).
  void dispose();
}

abstract class GaugePainter extends LivePainter {
  GaugePainter(this.values, this.options, super.repaint);

  final GaugeValues values;
  final Map<String, dynamic> options;

  // The static face, drawn once into an image at the screen's pixel size: Flutter's renderer would
  // otherwise draw all of its parts again on every redraw.
  ui.Image? _face;
  ui.Image? _over; // drawTop and the glass, drawn over the moving parts
  Size? _faceSize;
  String? _faceKey;

  // Device pixels per gauge unit in the current paint, and the moving parts kept as images.
  double _px = 1;
  final Map<String, ({ui.Image image, double px, Object? tag})> _sprites = {};

  static final Paint _imagePaint = Paint()..filterQuality = FilterQuality.medium;
  static final Paint _spritePaint = Paint()..filterQuality = FilterQuality.low;

  // What the last paint drew from: the values it read, whether data was live, the variable list.
  Map<String, ({double value, double untold})>? _drawn;
  bool _drawnLive = false;
  int _drawnGeneration = -1;

  /// A clock moves once a second, so only whole seconds count.
  static double _shown(String key, double v) => key == 'localTime' || key == 'zuluTime' ? v.floorToDouble() : v;

  /// True when a value this gauge drew has changed since its last paint (or it was never painted):
  /// only then does it need drawing again.
  @override
  bool get stale {
    final drawn = _drawn;
    if (drawn == null || _drawnLive != values.live || _drawnGeneration != values.generation) return true;
    for (final e in drawn.entries) {
      final now = _shown(e.key, values.peek(e.key, e.value.untold)), was = _shown(e.key, e.value.value);
      // Changes far below what a needle or a digit shows do not count (noisy sim values).
      if (now != was && (now - was).abs() > 1e-4 * math.min(1000, math.max(1, was.abs()))) return true;
    }
    return false;
  }

  @override
  void dispose() {
    _face?.dispose();
    _face = null;
    _over?.dispose();
    _over = null;
    for (final s in _sprites.values) {
      s.image.dispose();
    }
    _sprites.clear();
  }

  /// Static parts, in gauge units (called rarely).
  void drawFace(Canvas c);

  /// Moving parts, in gauge units (called on every redraw).
  void drawDynamic(Canvas c);

  /// Fixed parts drawn over the moving parts (symbols, lubber lines); default none. Drawn once, like
  /// the face: must not depend on values other than through [faceKey].
  void drawTop(Canvas c) {}

  /// Device pixels per gauge unit in the current paint.
  double get pxPerUnit => _px;

  /// Draws a moving part kept as an image: [draw] runs once (again when [tag] or the gauge's size
  /// changes) at the screen's pixel size; later calls only place the image, turned and moved by the
  /// canvas's current transform. [bounds] (gauge units) must hold everything [draw] draws. [draw] must
  /// not read values: whatever it shows from them goes into [tag].
  void sprite(Canvas c, String key, Rect bounds, void Function(Canvas c) draw, {Object? tag}) {
    final img = spriteImage(key, bounds, draw, tag: tag);
    c.drawImageRect(img, Rect.fromLTWH(0, 0, img.width.toDouble(), img.height.toDouble()),
        Rect.fromLTWH(bounds.left, bounds.top, img.width / _px, img.height / _px), _spritePaint);
  }

  /// The image [sprite] draws, for drawing it another way (e.g. as a shader filling a shape). Its
  /// top-left pixel is at [bounds].topLeft, [pxPerUnit] pixels per gauge unit.
  ui.Image spriteImage(String key, Rect bounds, void Function(Canvas c) draw, {Object? tag}) {
    final px = _px;
    final old = _sprites[key];
    if (old != null && old.px == px && old.tag == tag) return old.image;
    old?.image.dispose();
    final rec = ui.PictureRecorder();
    final c = Canvas(rec);
    c.scale(px);
    c.translate(-bounds.left, -bounds.top);
    draw(c);
    final pic = rec.endRecording();
    final img = pic.toImageSync(math.max(1, (bounds.width * px).ceil()), math.max(1, (bounds.height * px).ceil()));
    pic.dispose();
    _sprites[key] = (image: img, px: px, tag: tag);
    return img;
  }

  /// Needle from the centre to radius [len], at angle [a], with a soft shadow and a hub cap. Up to the radius [thin]
  /// it is only a line, so that what lies under it can be read.
  void drawNeedle(Canvas c, double a, double len, {double width = 12, double tail = 30, Color color = kNeedle, bool hub = true, double thin = 0}) {
    final key = '$len|$width|$tail|$thin|${color.toARGB32()}';
    final bounds = Rect.fromLTRB(-tail - 2, -width / 2 - 2, len + 2, width / 2 + 2);
    Path shape() => Path()
      ..addPolygon([
        if (thin > 0) ...[Offset(-tail, -1.5), Offset(thin, -1.5), Offset(thin, -width / 2)] else Offset(-tail, -width / 2),
        Offset(len - 22, -width / 2.4),
        Offset(len, 0),
        Offset(len - 22, width / 2.4),
        if (thin > 0) ...[Offset(thin, width / 2), Offset(thin, 1.5), Offset(-tail, 1.5)] else Offset(-tail, width / 2),
      ], true);
    // The shadow falls down-right of the needle whichever way it points: offset first, then turned.
    c.save();
    c.translate(5, 7);
    c.rotate(a);
    sprite(c, 'needle-shadow|$key', bounds.inflate(5), (s) => softShadow(s, 4, (paint) => s.drawPath(shape(), paint)));
    c.restore();
    c.save();
    c.rotate(a);
    sprite(c, 'needle|$key', bounds, (s) => s.drawPath(shape(), Paint()..color = color));
    c.restore();
    if (hub) drawHub(c, width);
  }

  void drawHub(Canvas c, double width) {
    sprite(c, 'hub|$width', Rect.fromCircle(center: Offset.zero, radius: width * 1.15 + 2), (s) => s.drawCircle(Offset.zero, width * 1.15, Paint()
      ..shader = ui.Gradient.radial(const Offset(-3, -3), width * 1.2, const [Color(0xFF4A4B4F), Color(0xFF141416)])));
  }

  /// Anything the static face depends on besides size and options (e.g. V-speeds from the sim).
  String faceKey() => '';

  @override
  void paint(Canvas canvas, Size size) {
    final reads = <String, ({double value, double untold})>{};
    values.startReads(reads);
    try {
      _paint(canvas, size);
    } finally {
      values.stopReads();
    }
    _drawn = reads;
    _drawnLive = values.live;
    _drawnGeneration = values.generation;
  }

  void _paint(Canvas canvas, Size size) {
    final s = math.min(size.width, size.height) / (2 * kR);
    final views = ui.PlatformDispatcher.instance.views;
    final dpr = views.isEmpty ? 1.0 : views.first.devicePixelRatio;
    _px = s * dpr;
    final key = faceKey();
    if (_face == null || _faceSize != size || _faceKey != key) {
      ui.Image render(void Function(Canvas c) draw) {
        final rec = ui.PictureRecorder();
        final c = Canvas(rec);
        c.scale(dpr);
        c.translate(size.width / 2, size.height / 2);
        c.scale(s);
        draw(c);
        final pic = rec.endRecording();
        final img = pic.toImageSync(math.max(1, (size.width * dpr).ceil()), math.max(1, (size.height * dpr).ceil()));
        pic.dispose();
        return img;
      }

      _face?.dispose();
      _over?.dispose();
      _face = render((c) {
        _drawCase(c);
        drawFace(c);
      });
      _over = render((c) {
        drawTop(c);
        _drawGlass(c);
      });
      _faceSize = size;
      _faceKey = key;
    }
    void image(ui.Image img) => canvas.drawImageRect(img, Rect.fromLTWH(0, 0, img.width.toDouble(), img.height.toDouble()), Offset.zero & size, _imagePaint);
    image(_face!);
    canvas.save();
    canvas.translate(size.width / 2, size.height / 2);
    canvas.scale(s);
    drawDynamic(canvas);
    canvas.restore();
    image(_over!);
    if (!values.live) {
      canvas.save();
      canvas.translate(size.width / 2, size.height / 2);
      canvas.scale(s);
      _offFlag(canvas);
      canvas.restore();
    }
  }

  void _drawCase(Canvas c) {
    // Backing plate with rounded corners and four screws.
    c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTRB(-kR, -kR, kR, kR), const Radius.circular(26)), Paint()..color = const Color(0xFF1A1B1D));
    for (final p in const [Offset(-176, -176), Offset(176, -176), Offset(-176, 176), Offset(176, 176)]) {
      c.drawCircle(p, 11, Paint()
        ..shader = ui.Gradient.radial(p - const Offset(3, 3), 12, const [Color(0xFF6A6C70), Color(0xFF2A2B2E)]));
      c.drawLine(p + const Offset(-7, 4), p + const Offset(7, -4), Paint()
        ..color = const Color(0xFF151517)
        ..strokeWidth = 2.5);
    }
    // Bezel ring: brushed dark metal.
    c.drawCircle(Offset.zero, kR - 2, Paint()
      ..shader = ui.Gradient.linear(const Offset(-150, -150), const Offset(150, 150), const [Color(0xFF5A5C60), Color(0xFF202124), Color(0xFF3C3E42)], const [0, 0.55, 1]));
    c.drawCircle(Offset.zero, kFaceR + 3, Paint()..color = const Color(0xFF060607));
    // Matte face, very slightly lighter towards the centre.
    c.drawCircle(Offset.zero, kFaceR, Paint()
      ..shader = ui.Gradient.radial(Offset.zero, kFaceR, const [Color(0xFF1C1D20), Color(0xFF0D0D0F)]));
  }

  void _drawGlass(Canvas c) {
    // Soft reflection across the upper left of the cover glass.
    c.drawCircle(Offset.zero, kFaceR, Paint()
      ..shader = ui.Gradient.linear(const Offset(-120, -170), const Offset(60, 40), const [Color(0x16FFFFFF), Color(0x00FFFFFF)]));
    // Inner shadow at the rim.
    c.drawCircle(Offset.zero, kFaceR - 6, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 12
      ..color = const Color(0x40000000));
  }

  void _offFlag(Canvas c) {
    c.drawCircle(Offset.zero, kFaceR, Paint()..color = const Color(0xA0000000));
    drawText(c, 'NO DATA', Offset.zero, 26, color: const Color(0xFFFF5050));
  }

  @override
  bool shouldRepaint(covariant GaugePainter old) => old.options != options;

  // ---- option helpers ----
  double opt(String k, double d) => (options[k] as num?)?.toDouble() ?? d;
  String optS(String k, String d) => (options[k] as String?) ?? d;
  List<double>? range(String k) {
    final r = options[k];
    if (r is List && r.length == 2) return [(r[0] as num).toDouble(), (r[1] as num).toDouble()];
    return null;
  }
}

// ---- colours ----

const Color kFace = Color(0xFF111214);
const Color kWhite = Color(0xFFF0EEE8); // slightly warm, like painted markings
const Color kGrey = Color(0xFFA8A8A8);
const Color kGreen = Color(0xFF1FAE4B);
const Color kYellow = Color(0xFFF2C21B);
const Color kRed = Color(0xFFE0322B);
const Color kNeedle = Color(0xFFF4F2EC);
const Color kOrange = Color(0xFFF08A1C);
const Color kMagenta = Color(0xFFE868E0);

Color namedColor(String? name) {
  switch (name) {
    case 'green':
      return kGreen;
    case 'yellow':
      return kYellow;
    case 'red':
      return kRed;
    case 'white':
      return kWhite;
    case 'blue':
      return const Color(0xFF3B82F6);
    default:
      return kWhite;
  }
}

// ---- drawing helpers (gauge units) ----

/// Angle in radians for a value on a dial; 0 rad points right, angles grow clockwise (screen space).
double dialAngle(double v, double min, double max, double startDeg, double sweepDeg) {
  final f = ((v - min) / (max - min)).clamp(-0.02, 1.02);
  return (startDeg + sweepDeg * f) * math.pi / 180;
}

Offset polar(double r, double a) => Offset(r * math.cos(a), r * math.sin(a));

void drawTick(Canvas c, double a, double r1, double r2, double width, [Color color = kWhite]) {
  c.drawLine(polar(r1, a), polar(r2, a), Paint()
    ..color = color
    ..strokeWidth = width
    ..strokeCap = StrokeCap.butt);
}

void drawArc(Canvas c, double r, double a1, double a2, double width, Color color) {
  c.drawArc(Rect.fromCircle(center: Offset.zero, radius: r), a1, a2 - a1, false, Paint()
    ..color = color
    ..style = PaintingStyle.stroke
    ..strokeWidth = width);
}

// Text laid out once and kept: a readout redraws the same few strings over and over.
final Map<String, TextPainter> _texts = {};

void drawText(Canvas c, String s, Offset at, double size, {Color color = kWhite, FontWeight weight = FontWeight.w700, double spacing = 0}) {
  final tp = laidOut(s, size, color: color, weight: weight, spacing: spacing);
  tp.paint(c, at - Offset(tp.width / 2, tp.height / 2));
}

/// One line of text, ready to draw. Use it at once: it is kept only until many others were asked for.
/// [blur]: drawn out of focus by this sigma: the light around words that glow.
TextPainter laidOut(String s, double size, {required Color color, FontWeight weight = FontWeight.w700, double spacing = 0, bool mono = false, double blur = 0}) {
  final key = '$s|$size|${color.toARGB32()}|${weight.value}|$spacing|$mono|$blur';
  var tp = _texts[key];
  if (tp == null) {
    if (_texts.length >= 512) {
      for (final t in _texts.values) {
        t.dispose();
      }
      _texts.clear();
    }
    tp = _texts[key] = TextPainter(
      text: TextSpan(text: s, style: TextStyle(color: blur > 0 ? null : color, foreground: blur > 0 ? (Paint()..color = color..maskFilter = MaskFilter.blur(BlurStyle.normal, blur)) : null, fontSize: size, fontWeight: weight, height: 1.0, letterSpacing: spacing, fontFamily: mono ? 'Consolas' : null, fontFamilyFallback: mono ? const ['Roboto Mono', 'monospace'] : null)),
      textDirection: TextDirection.ltr,
      textAlign: TextAlign.center,
    )..layout();
  }
  return tp;
}

/// A soft shadow without a live blur: the shape drawn three times, each wider and fainter, so its edge
/// fades out over about [spread]. [draw] draws the shape with the paint it is given; [stroke] is the
/// shape's own line width for shapes drawn as lines (null: a filled shape).
void softShadow(Canvas c, double spread, void Function(Paint p) draw, {double? stroke, int alpha = 0x66}) {
  final color = Color.fromARGB((alpha / 3).round(), 0, 0, 0);
  for (final k in const [0.0, 0.5, 1.0]) {
    final p = Paint()
      ..color = color
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    if (stroke != null) {
      draw(p
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke + 2 * spread * k);
    } else if (k == 0) {
      draw(p);
    } else {
      draw(p
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2 * spread * k);
    }
  }
}

String fmtNum(double v, int decimals) => decimals <= 0 ? v.round().toString() : v.toStringAsFixed(decimals);
