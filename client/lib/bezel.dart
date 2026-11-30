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

const _plateTop = Color(0xFF3B3E43), _plateBottom = Color(0xFF222428), _plateEdge = Color(0xFF0D0E10);
const _keyTop = Color(0xFF4B4F55), _keyBottom = Color(0xFF2A2C30), _keyDownTop = Color(0xFF25272A), _keyDownBottom = Color(0xFF383B40);
const _keyEdge = Color(0xFF101113), _text = Color(0xFFE6E6E3), _textDim = Color(0xFF7D8288), _print = Color(0xFFD4D4D0), _ring = Color(0xFF62B4FF);

/// Pixels of drag per knob click.
const double knobStep = 18;
const _longPress = Duration(milliseconds: 500);

/// The bezel plate (style "bezel") or the dark opening a screen sits in (style "recess").
class PanelPainter extends CustomPainter {
  PanelPainter(this.options);
  final Map<String, dynamic> options;

  @override
  void paint(Canvas c, Size s) {
    if (options['style'] == 'recess') {
      final r = RRect.fromRectAndRadius(Offset.zero & s, Radius.circular(s.shortestSide * 0.015 + 2));
      c.drawRRect(r, Paint()..color = const Color(0xFF030303));
      final e = math.max(2.0, s.shortestSide * 0.012);
      c.save();
      c.clipRRect(r);
      c.drawRect(Offset.zero & s, Paint()..style = PaintingStyle.stroke..strokeWidth = e * 2..color = const Color(0xE6000000));
      c.restore();
      c.drawLine(Offset(e, s.height - 0.5), Offset(s.width - e, s.height - 0.5), Paint()..color = const Color(0x1FFFFFFF));
      return;
    }
    final rad = math.min(28.0, s.shortestSide * 0.04);
    final r = RRect.fromRectAndRadius(const Offset(1, 1) & Size(s.width - 2, s.height - 2), Radius.circular(rad));
    c.drawRRect(r, Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [_plateTop, _plateBottom]).createShader(Offset.zero & s));
    // A fine grain so it reads as moulded plastic (a fixed pattern, like the editor's).
    c.save();
    c.clipRRect(r);
    final grain = Paint()..color = const Color(0x06FFFFFF);
    final n = (s.width * s.height / 900).floor();
    for (var k = 0; k < n; k++) {
      c.drawRect(Rect.fromLTWH((k * 7919) % s.width, ((k * 104729) / s.width) % s.height, 1, 1), grain);
    }
    c.restore();
    c.drawRRect(r, Paint()..style = PaintingStyle.stroke..strokeWidth = 2..color = _plateEdge);
    c.drawRRect(r.deflate(2), Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = const Color(0x1AFFFFFF));
  }

  @override
  bool shouldRepaint(PanelPainter old) => old.options != options;
}

/// Text printed on the bezel. [unit]: pixels per layout unit (the size option is in layout units).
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
    _paintText(c, s, text, size, _print, align: align);
  }

  @override
  bool shouldRepaint(LabelPainter old) => old.options != options || old.unit != unit;
}

/// One line of text, shrunk to fit the width, centred vertically.
void _paintText(Canvas c, Size s, String text, double size, Color color, {TextAlign align = TextAlign.center, double dy = 0, double maxWidth = 1}) {
  TextPainter layout(double px) => TextPainter(
        text: TextSpan(text: text, style: TextStyle(color: color, fontSize: px, fontWeight: FontWeight.w600)),
        textDirection: TextDirection.ltr,
        maxLines: 1,
      )..layout();
  var tp = layout(size);
  final limit = s.width * maxWidth;
  if (tp.width > limit && tp.width > 0) tp = layout(math.max(6, size * limit / tp.width));
  final x = switch (align) { TextAlign.left => 0.0, TextAlign.right => s.width - tp.width, _ => (s.width - tp.width) / 2 };
  tp.paint(c, Offset(x, (s.height - tp.height) / 2 + dy));
}

/// A bezel key: label or icon ("swap", "direct"), pushed in while pressed, dimmed when pressing is not possible.
class KeyPainter extends CustomPainter {
  KeyPainter(this.options, {this.pressed = false, this.dim = false});
  final Map<String, dynamic> options;
  final bool pressed, dim;

  @override
  void paint(Canvas c, Size s) {
    final round = options['round'] == true;
    final r = round ? s.shortestSide / 2 - 1 : math.min(8.0, s.shortestSide / 5);
    final Path shape = round
        ? (Path()..addOval(Rect.fromCircle(center: s.center(Offset.zero), radius: s.shortestSide / 2 - 1.5)))
        : (Path()..addRRect(RRect.fromRectAndRadius(Rect.fromLTWH(1.5, 1.5, s.width - 3, s.height - 4), Radius.circular(r))));
    if (!pressed) c.drawShadow(shape, Colors.black, 2.5, false);
    c.drawPath(
        shape,
        Paint()
          ..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: pressed ? [_keyDownTop, _keyDownBottom] : [_keyTop, _keyBottom])
              .createShader(Offset.zero & s));
    c.drawPath(shape, Paint()..style = PaintingStyle.stroke..strokeWidth = 1.5..color = _keyEdge);
    if (!pressed && !round) c.drawLine(Offset(r + 2, 3), Offset(s.width - r - 2, 3), Paint()..color = const Color(0x21FFFFFF));
    final color = dim ? _textDim : _text;
    final dy = pressed ? 1.0 : 0.0;
    final icon = options['icon'];
    if (icon is String) {
      _paintIcon(c, icon, s.center(Offset(0, dy)), math.min(s.height * 0.62, s.width * 0.5), color);
      return;
    }
    final label = '${options['label'] ?? ''}';
    if (label.isNotEmpty) _paintText(c, s, label, s.height * 0.36, color, dy: dy, maxWidth: 0.86);
  }

  void _paintIcon(Canvas c, String icon, Offset ctr, double size, Color color) {
    final line = Paint()..color = color..strokeWidth = math.max(1.5, size * 0.09)..strokeCap = StrokeCap.round;
    final fill = Paint()..color = color;
    final a = size * 0.45, head = size * 0.18;
    void arrowHead(double tx, double y, double dir) => c.drawPath(
        Path()
          ..moveTo(tx, y)
          ..lineTo(tx - dir * head, y - head * 0.8)
          ..lineTo(tx - dir * head, y + head * 0.8)
          ..close(),
        fill);
    if (icon == 'swap') {
      for (final (y, dir) in [(ctr.dy - size * 0.16, -1.0), (ctr.dy + size * 0.16, 1.0)]) {
        c.drawLine(Offset(ctr.dx - a, y), Offset(ctr.dx + a, y), line);
        arrowHead(ctr.dx + dir * a, y, dir);
      }
    } else if (icon == 'direct') {
      final tp = TextPainter(text: TextSpan(text: 'D', style: TextStyle(color: color, fontSize: size * 0.62, fontWeight: FontWeight.w700)), textDirection: TextDirection.ltr)..layout();
      tp.paint(c, Offset(ctr.dx - size * 0.22 - tp.width / 2, ctr.dy - tp.height / 2));
      c.drawLine(Offset(ctr.dx - size * 0.05, ctr.dy), Offset(ctr.dx + size * 0.4, ctr.dy), line);
      arrowHead(ctr.dx + size * 0.48, ctr.dy, 1);
    }
  }

  @override
  bool shouldRepaint(KeyPainter old) => old.options != options || old.pressed != pressed || old.dim != dim;
}

/// A knob: one or two knurled rings, drawn turned by their angles; on a dual knob the ring a drag turns
/// is marked with a thin light arc.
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
    final big = s.shortestSide / 2 - 3;
    void body(double rad, double angle, int teeth, Color light) {
      c.drawShadow(Path()..addOval(Rect.fromCircle(center: ctr, radius: rad)), Colors.black, rad * 0.08, false);
      c.drawCircle(
          ctr,
          rad,
          Paint()
            ..shader = RadialGradient(center: const Alignment(-0.3, -0.4), radius: 1, colors: [light, const Color(0xFF141517)])
                .createShader(Rect.fromCircle(center: ctr, radius: rad)));
      final ridge = Paint()..strokeWidth = math.max(1, rad * 0.035);
      for (var k = 0; k < teeth; k++) {
        final a = angle + k / teeth * math.pi * 2;
        ridge.color = k.isOdd ? const Color(0x8C000000) : const Color(0x1AFFFFFF);
        c.drawLine(ctr + Offset(math.cos(a), math.sin(a)) * rad * 0.86, ctr + Offset(math.cos(a), math.sin(a)) * rad * 0.99, ridge);
      }
      c.drawCircle(ctr, rad, Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = const Color(0xFF0A0A0B));
    }

    body(big, outer, dual ? 40 : 32, pushed && !dual ? const Color(0xFF2C2E32) : const Color(0xFF45484D));
    if (dual) {
      body(big * 0.6, inner, 26, pushed ? const Color(0xFF2C2E32) : const Color(0xFF50545A));
      final rad = ring == 'inner' ? big * 0.6 + 2 : big + 1.5;
      c.drawArc(Rect.fromCircle(center: ctr, radius: rad), -math.pi * 0.85, math.pi * 0.7, false,
          Paint()..style = PaintingStyle.stroke..strokeWidth = math.max(1.5, big * 0.04)..color = _ring.withValues(alpha: 0.75));
    } else {
      final a = outer - math.pi / 2;
      c.drawLine(ctr + Offset(math.cos(a), math.sin(a)) * big * 0.35, ctr + Offset(math.cos(a), math.sin(a)) * big * 0.75,
          Paint()..color = const Color(0x59FFFFFF)..strokeWidth = math.max(1.5, big * 0.05)..strokeCap = StrokeCap.round);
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
  // The current touch: where it started, clicks sent so far, and what it became.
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

  void _up(PointerEvent _) {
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
      // Takes taps and drags, so turning a knob neither opens the overlay bar nor scrolls anything.
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {},
        onVerticalDragStart: (_) {},
        child: CustomPaint(painter: KnobPainter(_o, ring: _ring, outer: _outer, inner: _inner, pushed: _pushed), size: Size.infinite),
      ),
    );
  }
}
