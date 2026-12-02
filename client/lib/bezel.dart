// Bezel items in a layout: the plate and screen recess ("panel"), printed text ("label"), keys ("button")
// and knobs ("knob") that press cockpit controls. KEEP IN SYNC with the editor's drawing
// (host/public/gauges.js: drawPanel, drawLabel, drawButton, drawKnob): same colours, proportions, shapes.
//
// Knob: tap switches between the rings of a dual knob, drag up turns right and down turns left (one click
// per [knobStep] pixels), a long press pushes, a mouse wheel turns. Same as local screens
// (host/public/screen.html).

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';
import 'overlay_gesture.dart';

const _plateTop = Color(0xFF3A3C40), _plateBottom = Color(0xFF2A2C2F), _plateEdge = Color(0xFF0A0A0B), _plateLight = Color(0x21FFFFFF);
const _frameTop = Color(0xFF323438), _frameBottom = Color(0xFF26282B);
const _keyTop = Color(0xFF5A5D63), _keyBottom = Color(0xFF36383C), _keyDownTop = Color(0xFF26282B), _keyDownBottom = Color(0xFF323438);
const _keyEdge = Color(0xFF0B0B0C), _text = Color(0xFFFFFFFF), _textDim = Color(0xFF8A8D92), _print = Color(0xFFF4F4F2);
const _knobLight = Color(0xFF6A6D73), _knobDark = Color(0xFF151618), _knobPushed = Color(0xFF3A3C40), _knobRim = Color(0xFF45484D);
// A condensed font, like the print on a real bezel (Android's own; elsewhere the default font).
const _font = 'sans-serif-condensed';

/// Pixels of drag per knob click.
const double knobStep = 18;
const _longPress = Duration(milliseconds: 500);

/// The bezel plate (style "bezel"), a raised frame section of it (style "frame", e.g. around the screen, with
/// a seam on each side) or the dark opening a screen sits in (style "recess").
class PanelPainter extends CustomPainter {
  PanelPainter(this.options);
  final Map<String, dynamic> options;

  @override
  void paint(Canvas c, Size s) {
    if (options['style'] == 'recess') {
      final r = RRect.fromRectAndRadius(Offset.zero & s, Radius.circular(s.shortestSide * 0.01 + 1));
      c.drawRRect(r, Paint()..color = const Color(0xFF020202));
      c.drawLine(Offset(2, s.height - 0.5), Offset(s.width - 2, s.height - 0.5), Paint()..color = const Color(0x0FFFFFFF));
      return;
    }
    final frame = options['style'] == 'frame';
    final rad = frame ? math.min(6.0, s.shortestSide * 0.01) : math.min(18.0, s.shortestSide * 0.025);
    final r = RRect.fromRectAndRadius(const Offset(1, 1) & Size(s.width - 2, s.height - 2), Radius.circular(rad));
    c.drawRRect(
        r,
        Paint()
          ..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: frame ? [_frameTop, _frameBottom] : [_plateTop, _plateBottom])
              .createShader(Offset.zero & s));
    // A fine grain so it reads as matte moulded plastic (a fixed pattern, like the editor's).
    c.save();
    c.clipRRect(r);
    final grain = Paint()..color = const Color(0x05FFFFFF);
    final n = (s.width * s.height / 700).floor();
    for (var k = 0; k < n; k++) {
      c.drawRect(Rect.fromLTWH((k * 7919) % s.width, ((k * 104729) / s.width) % s.height, 1, 1), grain);
    }
    c.restore();
    // Edges: a dark outline (the seam) and a faint light line inside it.
    c.drawRRect(r, Paint()..style = PaintingStyle.stroke..strokeWidth = 2..color = _plateEdge);
    c.drawRRect(r.deflate(1.5), Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = _plateLight);
  }

  @override
  bool shouldRepaint(PanelPainter old) => old.options != options;
}

/// Text printed on the bezel: white, bold, condensed. [unit]: pixels per layout unit (the size option is in
/// layout units).
class LabelPainter extends CustomPainter {
  LabelPainter(this.options, this.unit);
  final Map<String, dynamic> options;
  final double unit;

  @override
  void paint(Canvas c, Size s) {
    final text = '${options['text'] ?? ''}';
    if (text.isEmpty) return;
    final align = options['align'] == 'left' ? TextAlign.left : options['align'] == 'right' ? TextAlign.right : TextAlign.center;
    final size = ((options['size'] as num?)?.toDouble() ?? 22) * unit;
    _paintText(c, s, text, size, _print, align: align, weight: size < 14 * unit ? FontWeight.w600 : FontWeight.w700);
  }

  @override
  bool shouldRepaint(LabelPainter old) => old.options != options || old.unit != unit;
}

/// One line of text, shrunk to fit the width, centred vertically on [cy] (a fraction of the height).
void _paintText(Canvas c, Size s, String text, double size, Color color,
    {TextAlign align = TextAlign.center, double dy = 0, double maxWidth = 1, double cy = 0.5, FontWeight weight = FontWeight.w700}) {
  TextPainter layout(double px) => TextPainter(
        text: TextSpan(text: text, style: TextStyle(color: color, fontSize: px, fontWeight: weight, fontFamily: _font, height: 1)),
        textDirection: TextDirection.ltr,
        maxLines: 1,
      )..layout();
  var tp = layout(size);
  final limit = s.width * maxWidth;
  if (tp.width > limit && tp.width > 0) tp = layout(math.max(5, size * limit / tp.width));
  final x = switch (align) { TextAlign.left => 0.0, TextAlign.right => s.width - tp.width, _ => (s.width - tp.width) / 2 };
  tp.paint(c, Offset(x, s.height * cy - tp.height / 2 + dy));
}

/// A bezel key: a black rubber key with white print, or an icon ("swap", "direct", "up": a softkey's
/// triangle); pushed in while pressed, dimmed when pressing is not possible. A line break in the label puts a
/// small first line over a big second one (NOSE / UP).
class KeyPainter extends CustomPainter {
  KeyPainter(this.options, {this.pressed = false, this.dim = false});
  final Map<String, dynamic> options;
  final bool pressed, dim;

  @override
  void paint(Canvas c, Size s) {
    final round = options['round'] == true;
    final r = round ? s.shortestSide / 2 - 1 : math.min(6.0, s.shortestSide / 5);
    final Path shape = round
        ? (Path()..addOval(Rect.fromCircle(center: s.center(Offset.zero), radius: s.shortestSide / 2 - 1.5)))
        : (Path()..addRRect(RRect.fromRectAndRadius(Rect.fromLTWH(1.5, 1.5, s.width - 3, s.height - 4), Radius.circular(r))));
    if (!pressed) c.drawShadow(shape, Colors.black, 2, false);
    c.drawPath(
        shape,
        Paint()
          ..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: pressed ? [_keyDownTop, _keyDownBottom] : [_keyTop, _keyBottom])
              .createShader(Offset.zero & s));
    c.drawPath(shape, Paint()..style = PaintingStyle.stroke..strokeWidth = 1.5..color = _keyEdge);
    if (!pressed && !round) c.drawLine(Offset(r + 2, 3), Offset(s.width - r - 2, 3), Paint()..color = const Color(0x40FFFFFF));
    final color = dim ? _textDim : _text;
    final dy = pressed ? 1.0 : 0.0;
    final icon = options['icon'];
    if (icon is String) {
      _paintIcon(c, icon, s.center(Offset(0, dy)), math.min(s.height * 0.62, s.width * 0.5), color);
      return;
    }
    final label = '${options['label'] ?? ''}';
    if (label.isEmpty) return;
    final lines = label.split('\n');
    if (lines.length == 1) {
      _paintText(c, s, label, s.height * 0.4, color, dy: dy, maxWidth: 0.84);
    } else {
      _paintText(c, s, lines[0], s.height * 0.24, color, dy: dy, maxWidth: 0.84, cy: 0.3, weight: FontWeight.w600);
      _paintText(c, s, lines[1], s.height * 0.36, color, dy: dy, maxWidth: 0.84, cy: 0.64);
    }
  }

  void _paintIcon(Canvas c, String icon, Offset ctr, double size, Color color) {
    final line = Paint()..color = color..strokeWidth = math.max(1.5, size * 0.09)..strokeCap = StrokeCap.round;
    final fill = Paint()..color = color;
    final head = size * 0.2;
    void arrowHead(double tx, double y, double dir) => c.drawPath(
        Path()
          ..moveTo(tx, y)
          ..lineTo(tx - dir * head, y - head * 0.75)
          ..lineTo(tx - dir * head, y + head * 0.75)
          ..close(),
        fill);
    if (icon == 'swap') {
      final a = size * 0.55;
      c.drawLine(Offset(ctr.dx - a + head, ctr.dy), Offset(ctr.dx + a - head, ctr.dy), line);
      arrowHead(ctr.dx + a, ctr.dy, 1);
      arrowHead(ctr.dx - a, ctr.dy, -1);
    } else if (icon == 'direct') {
      final tp = TextPainter(
          text: TextSpan(text: 'D', style: TextStyle(color: color, fontSize: size * 0.66, fontWeight: FontWeight.w700, fontFamily: _font, height: 1)),
          textDirection: TextDirection.ltr)
        ..layout();
      tp.paint(c, Offset(ctr.dx - size * 0.24 - tp.width / 2, ctr.dy - tp.height / 2));
      c.drawLine(Offset(ctr.dx - size * 0.08, ctr.dy), Offset(ctr.dx + size * 0.34, ctr.dy), line);
      arrowHead(ctr.dx + size * 0.5, ctr.dy, 1);
    } else if (icon == 'up') {
      final t = size * 0.32;
      c.drawPath(
          Path()
            ..moveTo(ctr.dx, ctr.dy - t * 0.75)
            ..lineTo(ctr.dx + t, ctr.dy + t * 0.6)
            ..lineTo(ctr.dx - t, ctr.dy + t * 0.6)
            ..close(),
          fill);
    }
  }

  @override
  bool shouldRepaint(KeyPainter old) => old.options != options || old.pressed != pressed || old.dim != dim;
}

/// A knob: a small black knob seen from the front (a knurled rim and a smooth top), or a dual one (a smaller
/// knob on a bigger ring), drawn turned by their angles: the knurling moves as it turns. Drawn a little
/// smaller than its item (an easier target for a finger). On a dual knob a faint ring marks the ring a drag
/// turns.
class KnobPainter extends CustomPainter {
  KnobPainter(this.options, {this.ring = 'outer', this.outer = 0, this.inner = 0, this.pushed = false});
  final Map<String, dynamic> options;
  final String ring;
  final double outer, inner;
  final bool pushed;

  bool get dual => options['inner'] is Map;

  @override
  void paint(Canvas c, Size s) {
    final ctr = s.center(Offset.zero);
    final big = s.shortestSide / 2 * 0.86;
    void disc(double rad, Color light, Color dark) => c.drawCircle(
        ctr,
        rad,
        Paint()
          ..shader = RadialGradient(center: const Alignment(-0.35, -0.45), radius: 1, colors: [light, dark])
              .createShader(Rect.fromCircle(center: ctr, radius: rad)));
    void knob(double rad, double rIn, double angle, int teeth, bool down) {
      c.drawShadow(Path()..addOval(Rect.fromCircle(center: ctr, radius: rad)), Colors.black, rad * 0.12, false);
      disc(rad, _knobRim, _knobDark);
      // A dark outline: the knob stands off the plate.
      c.drawCircle(ctr, rad, Paint()..style = PaintingStyle.stroke..strokeWidth = math.max(1, rad * 0.04)..color = const Color(0xE6000000));
      final ridge = Paint()..strokeWidth = math.max(1, rad * math.pi * 2 / teeth / 2.2);
      for (var k = 0; k < teeth; k++) {
        final a = angle + k / teeth * math.pi * 2;
        // Ridges facing the light (top left) are lighter.
        final lit = 0.1 + 0.2 * math.max(0, math.cos(a + math.pi * 0.75));
        ridge.color = k.isOdd ? const Color(0x99000000) : Colors.white.withValues(alpha: lit);
        final dir = Offset(math.cos(a), math.sin(a));
        c.drawLine(ctr + dir * rIn, ctr + dir * rad * 0.98, ridge);
      }
      disc(rIn, down ? _knobPushed : _knobLight, _knobDark);
      c.drawCircle(ctr, rIn, Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = const Color(0xE6000000));
      // The rim's edge catching the light, top left.
      c.drawArc(Rect.fromCircle(center: ctr, radius: rad - 0.5), math.pi * 1.05, math.pi * 0.55, false,
          Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = const Color(0x59FFFFFF));
    }

    if (dual) {
      knob(big, big * 0.72, outer, 44, false);
      knob(big * 0.6, big * 0.42, inner, 30, pushed);
      c.drawCircle(ctr, ring == 'inner' ? big * 0.6 + 1.5 : big + 1.5,
          Paint()..style = PaintingStyle.stroke..strokeWidth = math.max(1, big * 0.025)..color = const Color(0x73FFFFFF));
    } else {
      knob(big, big * 0.74, outer, 40, pushed);
    }
  }

  @override
  bool shouldRepaint(KnobPainter old) => old.options != options || old.ring != ring || old.outer != outer || old.inner != inner || old.pushed != pushed;
}

/// A knob item: sends its rings' events when turned and its push event on a long press.
class KnobItem extends StatefulWidget {
  const KnobItem({super.key, required this.options, this.onPress});
  final Map<String, dynamic> options;
  final void Function(String event)? onPress;

  @override
  State<KnobItem> createState() => _KnobItemState();
}

class _KnobItemState extends State<KnobItem> {
  String _ring = 'outer';
  double _outer = 0, _inner = 0;
  bool _pushed = false;
  // The current touch (only the first finger counts): where it started, clicks sent so far, and what it became.
  int? _pointer;
  double? _startY;
  int _steps = 0;
  bool _moved = false, _didPush = false;
  Timer? _hold;

  Map<String, dynamic> get _o => widget.options;
  bool get _dual => _o['inner'] is Map;

  @override
  void dispose() {
    _hold?.cancel();
    super.dispose();
  }

  void _send(String? event) {
    if (event != null && event.isNotEmpty) widget.onPress?.call(event);
  }

  void _turn(int dir) {
    final inner = _ring == 'inner' && _dual;
    final r = (inner ? _o['inner'] : _o['outer']) as Map?;
    _send(r?[dir > 0 ? 'inc' : 'dec'] as String?);
    setState(() => inner ? _inner += dir * math.pi / 12 : _outer += dir * math.pi / 12);
  }

  void _down(PointerDownEvent e) {
    ControlTouches.take(e); // turning or tapping it is not the screen's double tap
    if (_pointer != null) return; // a second finger
    if (e.kind == PointerDeviceKind.mouse && e.buttons != kPrimaryMouseButton) return; // right-click: the overlay, not the knob
    _pointer = e.pointer;
    _startY = e.position.dy;
    _steps = 0;
    _moved = false;
    _didPush = false;
    _hold?.cancel();
    _hold = Timer(_longPress, () {
      final push = _o['push'] as String?;
      if (_moved || push == null || push.isEmpty || !mounted) return;
      _didPush = true;
      _send(push);
      setState(() => _pushed = true);
      Timer(const Duration(milliseconds: 200), () => mounted ? setState(() => _pushed = false) : null);
    });
  }

  void _move(PointerMoveEvent e) {
    if (e.pointer != _pointer) return;
    final start = _startY;
    if (start == null || _didPush) return;
    final dy = start - e.position.dy;
    if (!_moved && dy.abs() < 8) return;
    _moved = true;
    _hold?.cancel();
    final steps = (dy / knobStep).truncate();
    while (_steps < steps) {
      _steps++;
      _turn(1);
    }
    while (_steps > steps) {
      _steps--;
      _turn(-1);
    }
  }

  void _up(PointerEvent e) {
    if (e.pointer != _pointer) return;
    _pointer = null;
    _hold?.cancel();
    if (_startY != null && !_moved && !_didPush && _dual) setState(() => _ring = _ring == 'inner' ? 'outer' : 'inner');
    _startY = null;
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      onPointerDown: _down,
      onPointerMove: _move,
      onPointerUp: _up,
      onPointerCancel: _up,
      onPointerSignal: (e) {
        if (e is PointerScrollEvent) _turn(e.scrollDelta.dy < 0 ? 1 : -1);
      },
      // Takes drags, so turning a knob scrolls nothing.
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {},
        onVerticalDragStart: (_) {},
        child: CustomPaint(painter: KnobPainter(_o, ring: _ring, outer: _outer, inner: _inner, pushed: _pushed), size: Size.infinite),
      ),
    );
  }
}
