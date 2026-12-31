// Components: instruments, switches and panels people build themselves from simple parts, in the editor on the
// host. A layout item { component, values, def }: def is the component with its fields filled in by the host, so
// the app knows nothing of fields or of what a formula means; it asks for each formula's value by its text.
// KEEP IN SYNC with the browser: host/public/components.js (drawing and sums) and componentInput in
// host/public/screen.html (fingers). host/test/component-cases.json holds sums both must get right.
//
// Drawn again only when something it shows has changed: while it is drawn, what it works out from values and
// pictures is kept with how to work it out again (_read). Parts below and above the ones that can change are
// drawn once, into two images. A value that moves (a needle, a bar) glides between two samples like the gauges;
// words, colours, steps and touch areas use the last value the host told. Without data for 2 s it says so.

import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart' show mergeSort;
import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import 'bezel.dart';
import 'gauges/gauge_base.dart';
import 'gauges/gauge_values.dart';
import 'log.dart';
import 'overlay_gesture.dart';
import 'protocol.dart';

double _num(Object? v, [double fallback = 0]) => v is num && v.isFinite ? v.toDouble() : fallback;
double _clamp(double v, double lo, double hi) => math.max(lo, math.min(hi, v));
bool _near(double a, double b) => (a - b).abs() < 1e-6;
double _round(double v) => (v + 0.5).floorToDouble(); // halves go up, also below 0, as in the browser
List<Map> _maps(Object? list) => [for (final m in list is List ? list : const []) if (m is Map) m];
String _formula(Object? v) => v is String ? v : '';

// ---- what it needs ----

/// The filled-in component of an item; null when the host does not have it any more.
Map? componentDef(Map<String, dynamic> options) => options['def'] is Map ? options['def'] as Map : null;

/// Every formula a filled-in component needs from the host.
Set<String> formulas(Map? def) => {
      for (final p in _maps(def?['parts'])) ...[
        _formula(p['value']),
        if (p['bind'] case final Map binds)
          for (final b in _maps(binds.values.toList())) _formula(b['v']),
      ],
      for (final a in _maps(def?['areas'])) _formula(a['value']),
    }..remove('');

/// The formulas of all components in a layout.
Set<String> layoutFormulas(GaugeLayout layout) => {
      for (final g in layout.gauges)
        if (g.type == 'component') ...formulas(componentDef(g.options)),
    };

/// Whether an item on a layout shows a value: a display in its bezel does not (and values come 60 times a second).
bool showsValues(LayoutGauge g) => switch (g.type) {
      'glass' || 'panel' || 'label' || 'button' || 'knob' => false,
      'component' => formulas(componentDef(g.options)).isNotEmpty,
      _ => true,
    };

/// Pictures in components, from the host. It names them by what is in them, so one never changes.
class ComponentPictures extends ChangeNotifier {
  ComponentPictures(this._fetch);
  final Future<Uint8List> Function(String name) _fetch;

  static const _again = Duration(seconds: 5); // after a failure
  static const _longest = Duration(seconds: 30);

  final Map<String, ui.Image> _images = {};
  final Set<String> _asked = {}, _failed = {};
  final Set<Timer> _waits = {};
  bool _disposed = false;

  /// The picture, or null while it is not here; asking for it fetches it.
  ui.Image? get(String name) {
    if (name.isNotEmpty && !_disposed && !_images.containsKey(name) && _asked.add(name)) unawaited(_load(name));
    return _images[name];
  }

  Future<void> _load(String name) async {
    try {
      final codec = await ui.instantiateImageCodec(await _fetch(name).timeout(_longest));
      final image = (await codec.getNextFrame()).image;
      codec.dispose();
      if (_disposed) return image.dispose();
      _images[name] = image;
      notifyListeners();
    } catch (e) {
      if (_disposed) return;
      if (_failed.add(name)) AppLog.warn('components', 'picture $name: $e'); // once, not every 5 s
      late final Timer wait;
      _waits.add(wait = Timer(_again, () {
        _waits.remove(wait);
        _asked.remove(name);
        notifyListeners(); // who shows it asks again
      }));
    }
  }

  @override
  void dispose() {
    _disposed = true;
    for (final t in _waits) {
      t.cancel();
    }
    for (final i in _images.values) {
      i.dispose();
    }
    _images.clear();
    super.dispose();
  }
}

// ---- sums ----

/// A value through a table [[in, out], ...]: a straight line between two rows, the end rows beyond them. With
/// [step] (and always for colours and words): the last row at or below the value.
Object mapValue(Object? map, double v, {bool step = false}) {
  final rows = [for (final r in map is List ? map : const []) if (r is List && r.length > 1) (at: _num(r[0]), out: r[1] as Object? ?? 0)];
  if (rows.isEmpty) return v;
  mergeSort(rows, compare: (a, b) => a.at.compareTo(b.at));
  var i = rows.length - 1;
  while (i > 0 && rows[i].at > v + 1e-6) {
    i--;
  }
  final low = rows[i], high = i + 1 < rows.length ? rows[i + 1] : null;
  final from = low.out, to = high?.out;
  if (step || high == null || v <= low.at || from is! num || to is! num || high.at == low.at) return from;
  return from + (v - low.at) / (high.at - low.at) * (to - from);
}

/// A number as people read it: factor, decimals, leading zeros (pad); or the word for it (names).
String format(double v, Map o) {
  final names = o['names'];
  if (names is List && names.isNotEmpty) return '${mapValue(names, v, step: true)}';
  final shown = v * _num(o['factor'], 1), pad = _num(o['pad']);
  var s = shown.abs().toStringAsFixed(_clamp(_round(_num(o['decimals'])), 0, 6).toInt());
  final negative = shown < 0 && double.parse(s) != 0;
  if (pad > 0) {
    final [whole, ...rest] = s.split('.');
    s = [whole.padLeft(_clamp(pad, 0, 12).toInt(), '0'), ...rest].join('.');
  }
  return '${negative ? '-' : ''}$s';
}

/// The words of a text part: its text with the value in place of {}, or only the value.
String textWith(Map part, double v) => (_formula(part['text']).isEmpty ? '{}' : part['text'] as String).replaceFirst('{}', format(v, part));

/// A value on its way from one sample to the next. [around]: of a circle this long, the short way round. One
/// that changes by more than [jump] is not on its way: it is there.
double glide(double from, double to, double share, {double around = 0, double jump = double.infinity}) {
  var d = to - from;
  if (around > 0) {
    d %= around;
    if (d > around / 2) d -= around;
  } else if (d.abs() > jump) {
    return to;
  }
  return to - d * (1 - share);
}

/// Where a component lies in a box of this size: as large as fits, in the middle, [k] times its own size.
({double k, Offset at}) placeComponent(Map def, Size box) {
  final w = _num(def['width'], 100), h = _num(def['height'], 100);
  final k = math.min(box.width / w, box.height / h);
  return (k: k, at: Offset((box.width - w * k) / 2, (box.height - h * k) / 2));
}

/// The position a control is in: the nearest value; -1 when it has none.
int positionOf(Map area, double v) {
  var best = -1;
  final all = [for (final p in _maps(area['positions'])) (_num(p['value']) - v).abs()];
  for (var i = 0; i < all.length; i++) {
    if (best < 0 || all[i] < all[best]) best = i;
  }
  return best;
}

/// The position a tap at (x, y) asks for, the control being in position [now]. -1: none.
int choose(Map area, int now, double x, double y) {
  final all = _maps(area['positions']);
  if (all.isEmpty) return -1;
  final box = _box(area), middle = box.center;
  if (area['tap'] == 'next') return (now + 1) % all.length;
  if (area['tap'] == 'updown') {
    // Up or right: the next one. Down or left: the one before.
    final up = box.height >= box.width ? y < middle.dy : x > middle.dx;
    return (now + (up ? 1 : -1)).clamp(0, all.length - 1);
  }
  var best = 0;
  for (var i = 1; i < all.length; i++) {
    if (_far(area, all[i], x, y) < _far(area, all[best], x, y)) best = i;
  }
  return best;
}

double _far(Map area, Map p, double x, double y) {
  final middle = _box(area).center;
  return (Offset(_num(p['x'], middle.dx), _num(p['y'], middle.dy)) - Offset(x, y)).distance;
}

/// The position a finger that pulls the control has reached at (x, y), coming from position [i]: a lever is pulled as
/// often as it is tapped. The next one must be clearly nearer, so that it does not flutter halfway.
int pulled(Map area, int i, double x, double y) {
  final all = _maps(area['positions']);
  if (area['tap'] == 'next' || area['tap'] == 'updown' || i < 0 || i >= all.length) return i;
  final to = choose(area, i, x, y);
  return _far(area, all[to], x, y) < 0.7 * _far(area, all[i], x, y) ? to : i;
}

/// Where a finger can take hold of an area: a slider's reaches a little further than its way, so that the handle can
/// also be taken at its outer half when it stands at an end. Never beyond the component [def].
Rect touched(Map def, Map area) {
  final box = _box(area);
  if (area['type'] != 'slide') return box;
  final more = box.longestSide / 10, whole = (Offset.zero & Size(_num(def['width'], double.infinity), _num(def['height'], double.infinity))).expandToInclude(box);
  final wide = box.height >= box.width ? Rect.fromLTRB(box.left, box.top - more, box.right, box.bottom + more) : Rect.fromLTRB(box.left - more, box.top, box.right + more, box.bottom);
  return wide.intersect(whole);
}

/// A slider moved by (dx, dy) from where it stood at [value].
double slide(Map area, double value, double dx, double dy) {
  final box = _box(area), min = _num(area['min']), max = _num(area['max'], 100), step = _num(area['step']);
  final moved = value + (box.height >= box.width ? -dy / box.height : dx / box.width) * (max - min);
  double inside(double v) => _clamp(v, math.min(min, max), math.max(min, max));
  final v = inside(moved);
  // (Steps need not end at the end: 0 to 5 in steps of 2.)
  return _short(step > 0 ? inside(_round((v - min) / step) * step + min) : v);
}

/// An event with {} replaced by the number. Key events take whole numbers.
String eventWith(String event, double v) {
  final n = event.startsWith('K:') ? _round(v) : _short(v);
  return event.replaceAll('{}', n == n.truncateToDouble() && n.abs() < 1e15 ? '${n.toInt()}' : '$n');
}

double _short(double v) => double.parse(v.toStringAsFixed(6));
Rect _box(Map o) => Rect.fromLTWH(_num(o['x']), _num(o['y']), _num(o['w']), _num(o['h']));

// ---- drawing ----

/// What draws a component item: the component, or a note that the host does not have it.
LivePainter componentPainter(Map<String, dynamic> options, GaugeValues values, ComponentPictures? pictures, Listenable repaint) {
  final def = componentDef(options);
  return def == null ? _MissingPainter('${options['component'] ?? ''}', repaint) : ComponentPainter(def, values, pictures, repaint);
}

typedef _Shade = (Object how, List<(double, double)> stops);

/// Light and shade over a shape's own colour; the light comes from above. Each kind: how it runs over the shape
/// ('down', 'across' its short side, 'along' its long side, 'around', or a circle (middle x, middle y, radius) in
/// shares of the box) and its stops: (where, how much), lighter above 0, darker below.
const _shades = <String, List<_Shade>>{
  'soft': [('down', [(0, 0.09), (0.5, 0), (1, -0.22)])], // a plate
  'raised': [('down', [(0, 0.24), (0.1, 0.13), (0.55, 0), (1, -0.3)])], // a key
  'sunken': [('down', [(0, -0.6), (0.16, -0.24), (0.6, 0), (1, 0.06)])], // a hole or window
  'round': [((0.36, 0.24, 0.78), [(0, 0.4), (0.35, 0.12), (0.62, 0), (1, -0.5)])], // a knob
  'dome': [((0.5, 0.5, 0.5), [(0, 0.16), (0.6, 0), (1, -0.42)]), ((0.5, 0.24, 0.27), [(0, 0.5), (1, 0)])], // the glass of a lamp
  'metal': [('around', [(0, 0.3), (0.12, -0.08), (0.25, -0.34), (0.38, 0.1), (0.5, 0.2), (0.62, -0.08), (0.75, -0.34), (0.88, 0.1), (1, 0.3)])], // turned metal
  'tube': [('across', [(0, -0.45), (0.18, -0.05), (0.38, 0.4), (0.58, 0.05), (1, -0.5)])], // a lever
  'ridge': [('across', [(0, -0.42), (0.3, -0.03), (0.5, 0.26), (0.7, -0.03), (1, -0.42)])], // the same from any side: what turns
  'drum': [('along', [(0, -0.8), (0.3, 0), (0.7, 0), (1, -0.8)])], // a strip going around a drum
};

typedef _Read = ({Object? drawn, Object? Function() now, double slack});

class ComponentPainter extends LivePainter {
  ComponentPainter(this.def, this.values, this.pictures, super.repaint) : _parts = _maps(def['parts']), _follows = formulas(def).isNotEmpty {
    final live = [for (final (i, p) in _parts.indexed) if (p['bind'] != null || _formula(p['value']).isNotEmpty) i];
    if (live.isNotEmpty) _live = (first: live.first, last: live.last);
  }

  final Map def;
  final GaugeValues values;
  final ComponentPictures? pictures;
  final List<Map> _parts;
  final bool _follows; // shows or uses values of the sim

  /// The parts that can change, and everything between them, are drawn each time; the others are kept as images.
  ({int first, int last})? _live;
  ({ui.Image under, ui.Image over, Size size, double dpr, List<ui.Image?> pictures})? _still;

  // What the last paint showed, and how to work it out again. slack: a change this small is not seen.
  List<_Read>? _drawn;
  List<_Read> _reads = [];

  T _read<T>(T Function() now, {double slack = 0}) {
    final v = now();
    _reads.add((drawn: v, now: now, slack: slack));
    return v;
  }

  @override
  bool get stale {
    final drawn = _drawn;
    if (drawn == null) return true;
    for (final (:drawn, :now, :slack) in drawn) {
      final v = now();
      if (v is double && drawn is double ? (v - drawn).abs() > slack : v != drawn) return true;
    }
    return false;
  }

  @override
  void dispose() => _forgetStill();

  void _forgetStill() {
    _still?.under.dispose();
    _still?.over.dispose();
    _still = null;
  }

  @override
  bool shouldRepaint(ComponentPainter old) => !identical(old, this);

  @override
  void paint(Canvas canvas, Size size) {
    _reads = [];
    if (!size.isEmpty) {
      canvas.save();
      canvas.clipRect(Offset.zero & size);
      _paintAll(canvas, size);
      if (_follows && !_read(() => values.live)) _noData(canvas, size);
      canvas.restore();
    }
    _drawn = _reads;
  }

  void _paintAll(Canvas canvas, Size size) {
    final live = _live;
    if (live == null) return _drawParts(canvas, size, 0, _parts.length); // seldom drawn: as sharp as can be
    final views = ui.PlatformDispatcher.instance.views, dpr = views.isEmpty ? 1.0 : views.first.devicePixelRatio;
    // Read here, for they are drawn into the images only now and then.
    final shown = [for (final p in _parts) if (p['type'] == 'image') _picture(p)];
    var still = _still;
    if (still == null || still.size != size || still.dpr != dpr || !_same(still.pictures, shown)) {
      ui.Image render(int from, int to) {
        final rec = ui.PictureRecorder();
        final c = Canvas(rec)..scale(dpr);
        _drawParts(c, size, from, to);
        final pic = rec.endRecording();
        final img = pic.toImageSync(math.max(1, (size.width * dpr).ceil()), math.max(1, (size.height * dpr).ceil()));
        pic.dispose();
        return img;
      }

      _forgetStill();
      _still = still = (under: render(0, live.first), over: render(live.last + 1, _parts.length), size: size, dpr: dpr, pictures: shown);
    }
    void image(ui.Image i) => canvas.drawImageRect(i, Offset.zero & Size(i.width.toDouble(), i.height.toDouble()), Offset.zero & Size(i.width / dpr, i.height / dpr), Paint()..filterQuality = FilterQuality.medium);
    if (live.first > 0) image(still.under);
    _drawParts(canvas, size, live.first, live.last + 1);
    if (live.last + 1 < _parts.length) image(still.over);
  }

  /// What it shows is old: the host is lost, or sends nothing.
  void _noData(Canvas c, Size size) {
    final (:k, :at) = placeComponent(def, size);
    final box = Size(_num(def['width'], 100), _num(def['height'], 100));
    _alpha = 1;
    c.translate(at.dx, at.dy);
    c.scale(k);
    c.drawRect(Offset.zero & box, Paint()..color = const Color(0x73000000));
    _words(c, 'NO DATA', box.center(Offset.zero), _clamp(math.min(box.width / 6, box.height / 4), 6, 40), const Color(0xFFFF8A80), max: box.width * 0.9);
  }

  static bool _same(List<ui.Image?> a, List<ui.Image?> b) => a.indexed.every((e) => identical(e.$2, b[e.$1]));

  void _drawParts(Canvas c, Size size, int from, int to) {
    final (:k, :at) = placeComponent(def, size);
    c.save();
    c.translate(at.dx, at.dy);
    c.scale(k);
    for (final p in _parts.getRange(from, to)) {
      _drawPart(c, p);
    }
    c.restore();
  }

  // ---- what a value does to a part ----

  static ({String v, Object? map, bool step})? _bind(Map p, String prop) {
    final all = p['bind'], b = all is Map ? all[prop] : null;
    if (b is! Map || _formula(b['v']).isEmpty) return null;
    return (v: b['v'] as String, map: b['map'], step: b['step'] == true);
  }

  /// A number that glides, unless it changes by more than half of what it can be (a switch). A turn goes the
  /// short way round, unless its table says it is a needle that stops at both ends.
  double _number(Map p, String prop, double fallback, {double range = double.infinity, bool turn = false, double slack = 0.01}) {
    final b = _bind(p, prop);
    if (b == null) return fallback;
    double out(double v) => _num(mapValue(b.map, v, step: b.step), fallback);
    final ends = [for (final r in b.map is List ? b.map as List : const []) if (r is List && r.length > 1) _num(r[1])];
    if (ends.isNotEmpty) range = ends.reduce(math.max) - ends.reduce(math.min);
    final around = turn && (ends.isEmpty || range >= 360 - 1e-6) ? 360.0 : 0.0;
    return _read(() {
      if (b.step) return out(values.raw(b.v));
      final (:from, :to, :share) = values.between(b.v);
      return glide(out(from), out(to), share, around: around, jump: range / 2);
    }, slack: slack);
  }

  Color? _color(Map p, String prop, [String fallback = 'none']) {
    final own = p[prop] is String ? p[prop] as String : fallback, b = _bind(p, prop);
    if (b == null) return _parse(own);
    return _read(() {
      final v = mapValue(b.map, values.raw(b.v), step: true);
      return _parse(v is String ? v : own);
    });
  }

  /// #rgb, #rrggbb or #rrggbbaa; null for none.
  static Color? _parse(String s) {
    if (!s.startsWith('#')) return null;
    var hex = s.substring(1);
    if (hex.length == 3) hex = [for (final d in hex.split('')) '$d$d'].join();
    if (hex.length == 6) hex = '${hex}ff';
    final v = hex.length == 8 ? int.tryParse(hex, radix: 16) : null;
    return v == null ? null : Color((v & 0xff) << 24 | v >> 8);
  }

  ui.Image? _picture(Map p) => _read(() => pictures?.get(_formula(p['asset'])));

  // ---- parts ----

  double _alpha = 1, _turn = 0; // of the part being drawn (turn in radians)
  Color _faded(Color c) => c.withValues(alpha: c.a * _alpha);
  Paint _fill(Color c) => Paint()..color = _faded(c);
  Paint _line(Color c, double width, {bool round = false}) => Paint()
    ..style = PaintingStyle.stroke
    ..color = _faded(c)
    ..strokeWidth = width
    ..strokeCap = round ? StrokeCap.round : StrokeCap.butt
    ..strokeJoin = round ? StrokeJoin.round : StrokeJoin.miter;

  void _drawPart(Canvas c, Map p) {
    final show = _bind(p, 'show');
    if (show != null && !_read(() => _num(mapValue(show.map, values.raw(show.v), step: show.step), 1) != 0)) return;
    _alpha = _clamp(_num(p['opacity'], 1) * _number(p, 'opacity', 1, range: 1, slack: 0.0005), 0, 1);
    if (_alpha <= 0) return;
    final box = _box(p);
    c.save();
    c.translate(_number(p, 'x', 0), _number(p, 'y', 0));
    _turn = (_num(p['rotate']) + _number(p, 'rotate', 0, turn: true)) * math.pi / 180;
    if (_turn != 0) {
      final pivot = switch (p['pivot']) { [final x, final y, ...] => Offset(_num(x), _num(y)), _ => box.center };
      c.translate(pivot.dx, pivot.dy);
      c.rotate(_turn);
      c.translate(-pivot.dx, -pivot.dy);
    }
    if (p['type'] != 'arc' && _bind(p, 'reveal') != null) {
      // Only a share of it shows, from one side: a bar.
      final share = _reveal(p), w = box.width * share, h = box.height * share;
      c.clipRect(switch (p['revealFrom']) {
        'left' => Rect.fromLTWH(box.left, box.top, w, box.height),
        'right' => Rect.fromLTWH(box.right - w, box.top, w, box.height),
        'top' => Rect.fromLTWH(box.left, box.top, box.width, h),
        _ => Rect.fromLTWH(box.left, box.bottom - h, box.width, h),
      });
    }
    switch (p['type']) {
      case 'text':
        _text(c, p, box);
      case 'arc':
        _arc(c, p, box);
      case 'scale':
        _scale(c, p, box);
      case 'tape':
        _tape(c, p, box);
      case 'image':
        _image(c, p, box);
      default:
        _shape(c, p, box);
    }
    c.restore();
  }

  double _reveal(Map p) => _clamp(_number(p, 'reveal', 1, range: 1, slack: 0.0005), 0, 1);

  static Path _outline(Map p, Rect box) {
    switch (p['type']) {
      case 'ellipse':
        return Path()..addOval(box);
      case 'path':
        final points = [for (final q in p['points'] is List ? p['points'] as List : const []) if (q is List && q.length > 1) box.topLeft + Offset(_num(q[0]) * box.width, _num(q[1]) * box.height)];
        return Path()..addPolygon(points, p['closed'] != false);
      default:
        return Path()..addRRect(RRect.fromRectAndRadius(box, Radius.circular(_clamp(_num(p['radius']), 0, box.shortestSide / 2))));
    }
  }

  void _shape(Canvas c, Map p, Rect box) {
    final fill = _color(p, 'fill'), stroke = _color(p, 'stroke'), line = _num(p['line'], 2), outline = _outline(p, box);
    if (fill != null) {
      final glow = _num(p['glow']), shadow = _num(p['shadow']);
      if (glow > 0) {
        c.drawPath(outline, _blurred(fill.withValues(alpha: fill.a * fill.a), glow));
      } else if (shadow > 0) {
        // Shadows fall down on the screen, however far the part is turned.
        c.drawPath(outline.shift(Offset(math.sin(_turn), math.cos(_turn)) * shadow * 0.45), _blurred(Color.fromRGBO(0, 0, 0, 0.6 * fill.a), shadow));
      }
      c.drawPath(outline, _fill(fill));
      if (!box.isEmpty) {
        _shade(c, p, box, outline);
        if (_num(p['bevel']) > 0) _bevel(c, p, box, outline);
      }
    }
    if (stroke != null && line > 0) c.drawPath(outline, _line(stroke, line, round: true));
  }

  // As a browser blurs a canvas shadow.
  Paint _blurred(Color color, double blur) => _fill(color)..maskFilter = MaskFilter.blur(BlurStyle.normal, blur / 2);

  void _shade(Canvas c, Map p, Rect box, Path outline) {
    for (final (how, list) in _shades[p['shade']] ?? const <_Shade>[]) {
      final (colors, stops) = _stops(list);
      c.drawPath(outline, Paint()..shader = _gradient(how, box, colors, stops));
    }
  }

  // The edge of a shape in the light: bright above and dark below; of a hole the other way round. Inside the outline.
  void _bevel(Canvas c, Map p, Rect box, Path outline) {
    final (colors, stops) = _stops(p['shade'] == 'sunken' ? const [(0, -0.55), (0.5, -0.1), (1, 0.26)] : const [(0, 0.42), (0.45, 0.05), (1, -0.45)]);
    c.save();
    c.clipPath(outline);
    c.drawPath(outline, _line(const Color(0xFFFFFFFF), _num(p['bevel']) * 2, round: true)..shader = _gradient('down', box, colors, stops));
    c.restore();
  }

  static Shader _gradient(Object how, Rect box, List<Color> colors, List<double> stops) {
    if (how is (double, double, double)) {
      return ui.Gradient.radial(box.topLeft + Offset(box.width * how.$1, box.height * how.$2), box.longestSide * how.$3, colors, stops);
    }
    if (how == 'around') return SweepGradient(colors: colors, stops: stops, transform: const GradientRotation(-math.pi / 2)).createShader(box);
    final down = how == 'down' || (how == 'across' ? box.width > box.height : box.width <= box.height);
    return ui.Gradient.linear(box.topLeft, down ? box.bottomLeft : box.topRight, colors, stops);
  }

  /// Colours for the stops of a shade. Light turns into dark through nothing: where it does, white that cannot be
  /// seen becomes black that cannot be seen (between white and black a gradient would go through a grey).
  (List<Color>, List<double>) _stops(List<(double, double)> list) {
    final colors = <Color>[], stops = <double>[];
    void add(double at, double much, bool light) {
      colors.add(_faded(light ? Color.fromRGBO(255, 255, 255, much) : Color.fromRGBO(0, 0, 0, much)));
      stops.add(at);
    }

    for (final (i, (at, v)) in list.indexed) {
      final (at0, v0) = i > 0 ? list[i - 1] : (at, 0.0);
      final next = i + 1 < list.length ? list[i + 1].$2 : 0.0;
      if (v != 0) {
        if (v0 * v < 0) {
          final zero = at0 + (at - at0) * v0 / (v0 - v);
          add(zero, 0, v0 > 0);
          add(zero + 0.001, 0, v > 0);
        }
        add(at, v.abs(), v > 0);
      } else {
        if (v0 != 0) add(at, 0, v0 > 0);
        if (next != 0) add(at + (v0 != 0 ? 0.001 : 0), 0, next > 0);
      }
    }
    return (colors, stops);
  }

  /// One line of words, its anchor at (x, y), never wider than [max].
  void _words(Canvas c, String s, Offset at, double size, Color color, {Object? align, FontWeight weight = FontWeight.w600, bool mono = false, double max = double.infinity, double glow = 0}) {
    final line = laidOut(s, size, color: _faded(color), weight: weight, mono: mono), k = line.width > max ? max / line.width : 1.0;
    // Browsers put the middle of a line about 0.04 of its size higher; components.js moves it down by that.
    final from = Offset(align == 'left' ? 0 : align == 'right' ? -line.width : -line.width / 2, -line.height / 2);
    c.save();
    c.translate(at.dx, at.dy);
    c.scale(k);
    if (glow > 0 && k > 0) laidOut(s, size, color: _faded(color.withValues(alpha: color.a * color.a)), weight: weight, mono: mono, blur: glow / 2 / k).paint(c, from);
    // (Asked for again: making the glow may have thrown the line away.)
    laidOut(s, size, color: _faded(color), weight: weight, mono: mono).paint(c, from);
    c.restore();
  }

  void _text(Canvas c, Map p, Rect box) {
    final value = _formula(p['value']), size = _num(p['size'], 20), color = _color(p, 'color', '#ffffff');
    final s = value.isEmpty ? _formula(p['text']) : _read(() => textWith(p, values.raw(value)));
    if (color == null) return;
    final lines = s.split('\n'), x = switch (p['align']) { 'left' => box.left, 'right' => box.right, _ => box.center.dx };
    for (final (i, l) in lines.indexed) {
      _words(c, l, Offset(x, box.center.dy + (i - (lines.length - 1) / 2) * size * 1.15), size, color,
          align: p['align'], weight: p['bold'] == false ? FontWeight.w400 : FontWeight.w700, mono: p['font'] == 'mono', max: box.width, glow: _num(p['glow']));
    }
  }

  static double _angle(double deg) => (deg - 90) * math.pi / 180; // 0 is up, clockwise

  // Part of a circle, from one angle to another. With start and end: only between those two values, when the
  // whole stands for min to max (the green band of a gauge).
  void _arc(Canvas c, Map p, Rect box) {
    final line = _num(p['line'], 10), r = box.shortestSide / 2 - line / 2, min = _num(p['min']), max = _num(p['max'], 100);
    final first = _num(p['from'], -120), sweep = _num(p['to'], 120) - first;
    double at(double v) => first + (_near(max, min) ? 0 : _clamp((v - min) / (max - min), 0, 1)) * sweep;
    final from = at(_num(p['start'], min)), to = at(_num(p['end'], max)), end = from + (to - from) * _reveal(p), color = _color(p, 'color', '#ffffff');
    if (r <= 0 || _near(end, from) || color == null) return;
    c.drawArc(Rect.fromCircle(center: box.center, radius: r), _angle(from), (end - from) * math.pi / 180, false, _line(color, line));
  }

  // Marks and numbers around a circle. major and minor: a mark each so much; at most 400. mark: how long.
  void _scale(Canvas c, Map p, Rect box) {
    final size = _num(p['size'], 14), outside = p['labels'] == 'outside', r = box.shortestSide / 2 - (outside ? size * 1.4 : 0);
    final min = _num(p['min']), max = _num(p['max'], 100), from = _num(p['from'], -120), to = _num(p['to'], 120), line = _num(p['line'], 3), long = _num(p['mark'], r * 0.15);
    final color = _color(p, 'color', '#ffffff');
    if (r <= 0 || _near(max, min) || color == null) return;
    Offset on(double v, double radius) {
      final a = _angle(from + (v - min) / (max - min) * (to - from));
      return box.center + Offset(math.cos(a), math.sin(a)) * radius;
    }

    void each(double step, void Function(double v) draw) {
      final n = step > 0 ? ((max - min).abs() / step + 1e-6).floorToDouble() : double.infinity;
      if (n > 400) return;
      for (var i = 0; i <= n; i++) {
        draw(min + (max - min).sign * i * step);
      }
    }

    each(_num(p['minor']), (v) => c.drawLine(on(v, r), on(v, r - long * 0.55), _line(color, line * 0.6)));
    each(_num(p['major'], (max - min) / 5), (v) {
      c.drawLine(on(v, r), on(v, r - long), _line(color, line));
      if (p['labels'] != 'none') _words(c, format(v, p), on(v, outside ? r + size * 0.8 : r - long - size * 0.8), size, color);
    });
  }

  // A strip of numbers that moves behind a window: the value is at the middle. Taller than wide: up and down.
  void _tape(Canvas c, Map p, Rect box) {
    final upright = box.height >= box.width, span = _num(p['span'], 100), size = _num(p['size'], 16), line = _num(p['line'], 2), wrap = _num(p['wrap']);
    final major = _num(p['major'], 20), minorOwn = _num(p['minor'], major), minor = minorOwn == 0 ? major : minorOwn, color = _color(p, 'color', '#ffffff');
    if (span <= 0 || minor <= 0 || span / minor > 400 || color == null) return;
    final value = _formula(p['value']);
    final v = _read(() {
      final (:from, :to, :share) = values.between(value);
      return glide(from, to, share, around: wrap > 0 ? wrap : 0, jump: span / 2);
    }, slack: span * 0.0002);
    if (!((v / minor).abs() < 1e9)) return; // no strip is that long
    final length = upright ? box.height : box.width, cross = upright ? box.width : box.height, into = p['side'] == 'end' ? -1 : 1;
    // A place on the strip: along it from the middle, and across it from the edge with the marks.
    Offset on(double along, double across) {
      final a = into < 0 ? cross - across : across;
      return upright ? Offset(box.left + a, box.center.dy - along) : Offset(box.center.dx + along, box.top + a);
    }

    c.save();
    c.clipRect(box);
    final first = ((v - span / 2) / minor).floorToDouble() - 1, last = ((v + span / 2) / minor).ceilToDouble() + 1;
    for (var n = 0; n <= last - first; n++) {
      final at = (first + n) * minor, along = (at - v) * length / span;
      if (p['min'] is num && at < _num(p['min']) - 1e-6 || p['max'] is num && at > _num(p['max']) + 1e-6) continue;
      final big = major != 0 && _near(at / major, (at / major).roundToDouble());
      c.drawLine(on(along, 0), on(along, cross * (big ? 0.25 : 0.14)), _line(color, line));
      if (big) _words(c, format(wrap > 0 ? at % wrap : at, p), on(along, cross * 0.62), size, color, max: upright ? cross * 0.66 : double.infinity);
    }
    c.restore();
  }

  void _image(Canvas c, Map p, Rect box) {
    final img = _picture(p);
    if (img == null || box.isEmpty) return;
    final whole = Size(img.width.toDouble(), img.height.toDouble());
    final to = p['fit'] == 'fill' ? box : Alignment.center.inscribe(applyBoxFit(BoxFit.contain, whole, box.size).destination, box);
    c.drawImageRect(img, Offset.zero & whole, to, _fill(const Color(0xFFFFFFFF))..filterQuality = FilterQuality.medium);
  }
}

/// In place of a component that is not there any more.
class _MissingPainter extends LivePainter {
  _MissingPainter(this.name, super.repaint);
  final String name;
  bool _drawn = false;

  @override
  bool get stale => !_drawn;
  @override
  void dispose() {}
  @override
  bool shouldRepaint(_MissingPainter old) => old.name != name;

  @override
  void paint(Canvas canvas, Size size) {
    _drawn = true;
    const grey = Color(0xFF8C99A6);
    final line = Paint()
      ..style = PaintingStyle.stroke
      ..color = grey;
    for (final edge in (Path()..addRect((Offset.zero & size).deflate(math.min(1, size.shortestSide / 2)))).computeMetrics()) {
      for (var at = 0.0; at < edge.length; at += 10) {
        canvas.drawPath(edge.extractPath(at, at + 6), line);
      }
    }
    final words = laidOut('No component "$name"', _clamp(size.height * 0.14, 8, 18), color: grey, weight: FontWeight.w600);
    canvas.translate(size.width / 2, size.height / 2);
    canvas.scale(math.min(1, size.width * 0.9 / words.width));
    words.paint(canvas, Offset(-words.width / 2, -words.height / 2));
  }
}

// ---- fingers ----

/// A component in a layout: its picture, and its touch areas over it. Beside the areas a touch goes through to
/// what lies under it.
class ComponentItem extends StatelessWidget {
  const ComponentItem({super.key, required this.id, required this.options, required this.painter, required this.values, this.onPress, this.onHold, this.onRelease, this.drops = 0, this.selection});

  /// The item's own name in the layout.
  final String id;
  final Map<String, dynamic> options;
  final CustomPainter painter;
  final GaugeValues values;
  /// The events of one touch.
  final void Function(List<String> events)? onPress;
  final void Function(String id, List<String> down, List<String> up)? onHold;
  final void Function(String id)? onRelease;

  /// Changes when the connection was lost: what is held ends (the host has let go by itself).
  final int drops;
  final KnobSelection? selection;

  @override
  Widget build(BuildContext context) {
    final picture = IgnorePointer(child: CustomPaint(painter: painter, size: Size.infinite));
    final def = componentDef(options), areas = _maps(def?['areas']);
    if (def == null || areas.isEmpty) return picture;
    return LayoutBuilder(builder: (context, limits) {
      final (:k, :at) = placeComponent(def, limits.biggest);
      return Stack(children: [
        Positioned.fill(child: picture),
        for (final (i, a) in areas.indexed)
          Positioned.fromRect(
            rect: at + touched(def, a).topLeft * k & touched(def, a).size * k,
            child: a['type'] == 'turn' ? _turn(a) : _Area(item: this, area: a, id: '$id/$i', k: k),
          ),
      ]);
    });
  }

  /// Turned like any knob (bezel.dart), but drawn by the component.
  Widget _turn(Map a) => KnobItem(
        options: {
          'outer': {'inc': a['inc'], 'dec': a['dec']},
          if (eventsOf(a['incInner']).isNotEmpty || eventsOf(a['decInner']).isNotEmpty) 'inner': {'inc': a['incInner'], 'dec': a['decInner']},
          'push': a['push'],
        },
        onPress: onPress,
        selection: selection,
        face: ({required pushed, required selected, required ring}) => _Mark(pushed ? _pressedMark : selected ? _selectedMark : null, 0.5, ring: pushed ? null : ring),
      );
}

const _innerRing = 0.58; // of a knob with two rings (components.js: INNER_RING)
const _pressedMark = Color(0x24FFFFFF), _selectedMark = Color(0x4D29CC5C);

/// Shows over a touch area that a finger is on it, or that a drag anywhere turns it.
class _Mark extends CustomPainter {
  _Mark(this.color, this.round, {this.ring});
  final Color? color;
  final double round;

  /// The ring of a knob with two that a drag turns: 'outer' or 'inner'.
  final String? ring;

  @override
  void paint(Canvas canvas, Size size) {
    if (color case final color?) {
      final paint = Paint()..color = color, r = size.shortestSide / 2, middle = size.center(Offset.zero);
      Rect circle(double r) => Rect.fromCircle(center: middle, radius: r);
      switch (ring) {
        case 'inner':
          canvas.drawCircle(middle, r * _innerRing, paint);
        case 'outer':
          canvas.drawPath(Path()..fillType = PathFillType.evenOdd..addOval(circle(r))..addOval(circle(r * _innerRing)), paint);
        default:
          canvas.drawRRect(RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(size.shortestSide * round)), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_Mark old) => old.color != color || old.round != round || old.ring != ring;
}

/// A touch area that is no knob. One finger at a time on it; more areas can have one each.
class _Area extends StatefulWidget {
  const _Area({required this.item, required this.area, required this.id, required this.k});
  final ComponentItem item;
  final Map area;
  final String id;
  final double k; // pixels per unit of the component

  @override
  State<_Area> createState() => _AreaState();
}

class _AreaState extends State<_Area> {
  late final _Input? _input = switch (widget.area['type']) {
    'press' => _Press(this),
    'choose' => _Choose(this),
    'slide' => _Slide(this),
    _ => null, // from a newer host
  };
  ({int pointer, Offset at})? _finger;
  Timer? _mark; // a short tap shows too

  void press(List<String> events) {
    if (events.isNotEmpty) widget.item.onPress?.call(events);
  }

  /// Draws the mark again.
  void redraw() => setState(() {});

  bool get _hasValue => _formula(widget.area['value']).isNotEmpty;

  /// The last value told; null when the area has none, or nobody knows it.
  double? get value => _hasValue ? widget.item.values.told(widget.area['value'] as String) : null;

  /// Where the control is should be known, and is not: "the next one" could be any, and a slider would jump.
  bool get lost => _hasValue && value == null;

  @override
  void didUpdateWidget(_Area old) {
    super.didUpdateWidget(old);
    if (old.item.drops != widget.item.drops) _end();
  }

  @override
  void dispose() {
    _end();
    _mark?.cancel();
    _input?.dispose();
    super.dispose();
  }

  void _down(PointerDownEvent e) {
    ControlTouches.take(e); // twice fast is two presses, not the screen's double tap
    final input = _input;
    if (input == null || _finger != null) return;
    if (e.kind == PointerDeviceKind.mouse && e.buttons != kPrimaryMouseButton) return; // right-click: the overlay
    _mark?.cancel();
    setState(() {
      _finger = (pointer: e.pointer, at: e.localPosition);
      _mark = Timer(const Duration(milliseconds: 150), () => setState(() => _mark = null));
    });
    final at = _box(widget.area).topLeft + e.localPosition / widget.k;
    input.down(at.dx, at.dy);
  }

  void _move(PointerMoveEvent e) {
    final finger = _finger;
    if (finger == null || e.pointer != finger.pointer) return;
    final by = (e.localPosition - finger.at) / widget.k;
    _input?.move(by.dx, by.dy);
  }

  void _up(PointerEvent e) {
    if (e.pointer != _finger?.pointer) return;
    setState(_end);
  }

  /// The finger is up, or counts no more: what it holds is let go.
  void _end() {
    if (_finger == null) return;
    _finger = null;
    _input?.up();
  }

  @override
  Widget build(BuildContext context) => Listener(
        onPointerDown: _down,
        onPointerMove: _move,
        onPointerUp: _up,
        onPointerCancel: _up,
        // Takes taps and drags, so nothing behind it moves.
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () {},
          onVerticalDragStart: (_) {},
          onHorizontalDragStart: (_) {},
          child: CustomPaint(painter: _Mark(_finger != null || _mark != null ? _pressedMark : (_input?.open ?? false) ? _selectedMark : null, 0.12), size: Size.infinite),
        ),
      );
}

/// What a finger does on one kind of area. [down] gets a place in the component, [move] how far it is from there.
abstract class _Input {
  _Input(this.at);
  final _AreaState at;
  Map get area => at.widget.area;

  /// It waits for one more tap: its cover is open.
  bool get open => false;

  void down(double x, double y);
  void move(double dx, double dy) {}
  void up() {}
  void dispose() {}
}

class _Press extends _Input {
  _Press(super.at);
  static const _repeatAfter = Duration(milliseconds: 400);
  Timer? _repeat;

  // The same on every connection of this window, as in a browser.
  static final String _run = math.Random().nextInt(1 << 32).toRadixString(36);
  String get _id => '$_run/${at.widget.id}';

  @override
  void down(double x, double y) {
    final events = eventsOf(area['events']), release = eventsOf(area['release']), every = _num(area['repeat']);
    if (release.isNotEmpty) return at.widget.item.onHold?.call(_id, events, release);
    at.press(events);
    if (every <= 0) return;
    _repeat = Timer(_repeatAfter, () {
      _repeat = Timer.periodic(Duration(milliseconds: math.max(50, every.round())), (_) => at.press(events));
    });
  }

  @override
  void up() {
    _repeat?.cancel();
    if (eventsOf(area['release']).isNotEmpty) at.widget.item.onRelease?.call(_id);
  }
}

class _Choose extends _Input {
  _Choose(super.at);
  int? _last; // the position asked for
  Timer? _fresh; // it counts until the sim has had time to tell it
  Timer? _cover; // while the cover is open
  Offset? _from; // where the finger went down, while it can pull

  @override
  bool get open => _cover != null;

  @override
  void down(double x, double y) {
    _from = null;
    final value = at.value;
    if (_fresh == null && at.lost && (area['tap'] == 'next' || area['tap'] == 'updown')) return;
    final now = _fresh != null || value == null ? (at.lost && _fresh == null ? -1 : _last ?? -1) : positionOf(area, value);
    final i = choose(area, now, x, y);
    if (i < 0 || (i == now && area['tap'] == 'updown')) return;
    // In its first position the switch is under its cover: one tap opens that, the next one switches.
    final closed = area['cover'] == true && now <= 0 && !open;
    _cover?.cancel();
    _cover = !closed
        ? null
        : Timer(const Duration(seconds: 5), () {
            _cover = null;
            at.redraw();
          });
    if (closed) return;
    _from = Offset(x, y);
    _ask(i);
  }

  void _ask(int i) {
    _last = i;
    _fresh?.cancel();
    _fresh = Timer(const Duration(milliseconds: 700), () => _fresh = null);
    at.press(eventsOf(_maps(area['positions'])[i]['events']));
  }

  @override
  void move(double dx, double dy) {
    final from = _from, last = _last;
    if (from == null || last == null) return;
    final i = pulled(area, last, from.dx + dx, from.dy + dy);
    if (i != last) _ask(i);
  }

  @override
  void dispose() {
    _fresh?.cancel();
    _cover?.cancel();
  }
}

class _Slide extends _Input {
  _Slide(super.at);
  static const _every = Duration(milliseconds: 60);
  double _from = 0;
  bool _lost = false;
  double? _value, _sent, _left; // where the finger is, what was sent of it, where the last one left it
  Timer? _wait;

  @override
  void down(double x, double y) {
    _lost = at.lost;
    _from = at.value ?? _left ?? _num(area['min']);
    _value = _sent = null;
  }

  @override
  void move(double dx, double dy) {
    if (_lost) return;
    _left = _value = slide(area, _from, dx, dy);
    if (_wait == null) _send();
  }

  void _send() {
    final v = _value;
    if (v == null || v == _sent) return;
    _sent = v;
    _wait?.cancel();
    _wait = Timer(_every, () {
      _wait = null;
      _send();
    });
    at.press([for (final e in eventsOf(area['events'])) eventWith(e, v)]);
  }

  @override
  void up() => _send(); // where the finger left it

  @override
  void dispose() => _wait?.cancel();
}
