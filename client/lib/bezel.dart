// Bezel items in a layout: the plate and screen recess ("panel"), printed text ("label"), keys ("button")
// and knobs ("knob") that press cockpit controls. KEEP IN SYNC with the editor's drawing
// (host/public/gauges.js: drawPanel, drawLabel, drawButton, drawKnob): same colours, proportions, shapes.
//
// Knob: drag up (or right) turns right and down (or left) turns left, one click per [knobStep] pixels (a drag
// follows the direction it first moved in, up/down or left/right, so diagonals do not cancel out); a long
// press pushes; a mouse wheel turns. In a layout (with a [KnobSelection]) a tap selects the knob: its ring
// turns green, and a drag anywhere on the layout that is not a key turns it, so a knob at the screen's
// edge has room. Tapping it again switches a dual knob's ring (a single knob: deselects); it is deselected
// 5 s after it was last used (turned or touched). Each device can change these ([KnobOptions], the app's Settings). Without
// a selection a tap switches the rings. Same as local screens (host/public/screen.html).

import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';
import 'overlay_gesture.dart';

const _plateTop = Color(0xFF3A3C40), _plateBottom = Color(0xFF2A2C2F), _plateEdge = Color(0xFF0A0A0B), _plateLight = Color(0x21FFFFFF);
const _frameTop = Color(0xFF323438), _frameBottom = Color(0xFF26282B);
const _keyTop = Color(0xFF5A5D63), _keyBottom = Color(0xFF36383C), _keyDownTop = Color(0xFF26282B), _keyDownBottom = Color(0xFF323438);
const _keyEdge = Color(0xFF0B0B0C), _text = Color(0xFFFFFFFF), _textDim = Color(0xFF8A8D92), _print = Color(0xFFF4F4F2);
const _selected = Color(0x6629CC5C); // the selected knob's active ring: see-through green
const _knobLight = Color(0xFF6A6D73), _knobDark = Color(0xFF151618), _knobPushed = Color(0xFF3A3C40), _knobRim = Color(0xFF45484D);
// A condensed font, like the print on a real bezel (Android's own; elsewhere the default font).
const _font = 'sans-serif-condensed';

/// The events of a control: one, or a list of them (components).
List<String> eventsOf(Object? events) => [for (final e in events is List ? events : [events]) if (e is String && e.isNotEmpty) e];

/// Pixels of drag per knob click.
const double knobStep = 18;
const _longPress = Duration(milliseconds: 500);

/// A colour of an item's own ("#rrggbb"), or null.
Color? _ownColor(Object? c) => c is String && RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(c) ? Color(0xFF000000 | int.parse(c.substring(1), radix: 16)) : null;

/// A colour made lighter or darker.
Color _shade(Color c, double k) {
  int part(int shift) => math.min(255, (((c.toARGB32() >> shift) & 0xFF) * k).round());
  return Color.fromARGB(255, part(16), part(8), part(0));
}

/// The bezel plate (style "bezel"), a raised frame section of it (style "frame", e.g. around the screen, with
/// a seam on each side) or the dark opening a screen sits in (style "recess"). Plate and frame can have a colour.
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
    final frame = options['style'] == 'frame', own = _ownColor(options['color']);
    final colors = own != null
        ? [_shade(own, frame ? 1.04 : 1.2), _shade(own, frame ? 0.79 : 0.875)]
        : frame ? [_frameTop, _frameBottom] : [_plateTop, _plateBottom];
    final rad = frame ? math.min(6.0, s.shortestSide * 0.01) : math.min(18.0, s.shortestSide * 0.025);
    final r = RRect.fromRectAndRadius(const Offset(1, 1) & Size(s.width - 2, s.height - 2), Radius.circular(rad));
    c.drawRRect(
        r,
        Paint()
          ..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: colors)
              .createShader(Offset.zero & s));
    // A fine grain so it reads as matte moulded plastic (a fixed pattern, like the editor's).
    // In one go: a full screen has thousands, and they are drawn with every frame of the video in the bezel.
    c.save();
    c.clipRRect(r);
    final n = (s.width * s.height / 700).floor(), grain = Float32List(2 * n);
    for (var k = 0; k < n; k++) {
      grain[2 * k] = (k * 7919) % s.width + 0.5;
      grain[2 * k + 1] = ((k * 104729) / s.width) % s.height + 0.5;
    }
    c.drawRawPoints(ui.PointMode.points, grain, Paint()..color = const Color(0x05FFFFFF)..strokeWidth = 1..strokeCap = StrokeCap.square);
    c.restore();
    // Edges: a dark outline (the seam) and a faint light line inside it.
    c.drawRRect(r, Paint()..style = PaintingStyle.stroke..strokeWidth = 2..color = _plateEdge);
    c.drawRRect(r.deflate(1.5), Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = _plateLight);
  }

  @override
  bool shouldRepaint(PanelPainter old) => old.options != options;
}

/// Text printed on the bezel: bold, condensed, white or in a colour of its own. A line that is too wide makes all of it
/// smaller. [unit]: pixels per layout unit (the size option is in layout units).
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
    final weight = size < 14 * unit ? FontWeight.w600 : FontWeight.w700, color = _ownColor(options['color']) ?? _print, lines = text.split('\n');
    final px = lines.map((line) => _fitSize(s, line, size, weight: weight)).reduce(math.min);
    for (final (i, line) in lines.indexed) {
      _paintText(c, s, line, px, color, align: align, weight: weight, dy: (i - (lines.length - 1) / 2) * _line * px);
    }
  }

  @override
  bool shouldRepaint(LabelPainter old) => old.options != options || old.unit != unit;
}

const _line = 1.2; // from one line of text to the next

TextPainter _layoutText(String text, double px, Color color, FontWeight weight) => TextPainter(
      text: TextSpan(text: text, style: TextStyle(color: color, fontSize: px, fontWeight: weight, fontFamily: _font, height: 1)),
      textDirection: TextDirection.ltr,
      maxLines: 1,
    )..layout();

/// The size in which a line of text fits the width, [size] at most.
double _fitSize(Size s, String text, double size, {double maxWidth = 1, FontWeight weight = FontWeight.w700}) {
  final tp = _layoutText(text, size, _text, weight), limit = s.width * maxWidth;
  final width = tp.width;
  tp.dispose();
  return width > limit && width > 0 ? math.max(5, size * limit / width) : size;
}

/// One line of text, shrunk to fit the width, centred vertically on [cy] (a fraction of the height).
void _paintText(Canvas c, Size s, String text, double size, Color color,
    {TextAlign align = TextAlign.center, double dy = 0, double maxWidth = 1, double cy = 0.5, FontWeight weight = FontWeight.w700}) {
  final tp = _layoutText(text, _fitSize(s, text, size, maxWidth: maxWidth, weight: weight), color, weight);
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
  KnobPainter(this.options, {this.ring = 'outer', this.outer = 0, this.inner = 0, this.pushed = false, this.selected = false});
  final Map<String, dynamic> options;
  final String ring;
  final double outer, inner;
  final bool pushed, selected;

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
      if (selected) {
        final green = Paint()..color = _selected;
        if (ring == 'inner') {
          c.drawCircle(ctr, big * 0.6, green);
        } else {
          c.drawPath(Path()..fillType = PathFillType.evenOdd..addOval(Rect.fromCircle(center: ctr, radius: big))..addOval(Rect.fromCircle(center: ctr, radius: big * 0.6)), green);
        }
      } else {
        c.drawCircle(ctr, ring == 'inner' ? big * 0.6 + 1.5 : big + 1.5,
            Paint()..style = PaintingStyle.stroke..strokeWidth = math.max(1, big * 0.025)..color = const Color(0x73FFFFFF));
      }
    } else {
      knob(big, big * 0.74, outer, 40, pushed);
      if (selected) c.drawCircle(ctr, big, Paint()..color = _selected);
    }
  }

  @override
  bool shouldRepaint(KnobPainter old) => old.options != options || old.ring != ring || old.outer != outer || old.inner != inner || old.pushed != pushed || old.selected != selected;
}

/// How knobs behave on this device (the app's Settings › Knobs).
class KnobOptions {
  const KnobOptions({this.holdSeconds = 5, this.dragAnywhere = true, this.tapDeselects = true});

  /// A selected knob is deselected this long after it was last used (turned or touched); 0: until a tap on
  /// an empty part of the layout (or another knob).
  final int holdSeconds;

  /// While a knob is selected, a drag anywhere on the layout (not on a key) turns it. Off: knobs turn only
  /// when dragged on themselves.
  final bool dragAnywhere;

  /// Tapping a selected single knob deselects it (off: it stays selected until its time is up).
  final bool tapDeselects;

  static const holdChoices = [3, 5, 10, 30, 0];

  @override
  bool operator ==(Object other) => other is KnobOptions && other.holdSeconds == holdSeconds && other.dragAnywhere == dragAnywhere && other.tapDeselects == tapDeselects;

  @override
  int get hashCode => Object.hash(holdSeconds, dragAnywhere, tapDeselects);
}

/// The knob a drag anywhere on the layout turns: the last one tapped, until [KnobOptions.holdSeconds] after
/// it was last used, or until it is tapped off.
class KnobSelection extends ChangeNotifier {
  KnobSelection([this.options = const KnobOptions()]);
  KnobOptions options;
  Object? _owner;

  /// Fingers on knobs right now: while one is turning a knob, a drag elsewhere turns nothing (a second
  /// finger or a resting palm would turn it twice as fast).
  int knobTouches = 0;

  /// A finger beside the knobs has the drag that turns it: the next one is a finger like any other.
  bool dragging = false;

  /// Would the next finger beside the knobs turn the selected one?
  bool get wantsDrag => active && options.dragAnywhere && knobTouches == 0 && !dragging;
  void Function(int dir)? _turn;
  Timer? _timer;

  bool get active => _owner != null;
  bool isSelected(Object owner) => _owner == owner;

  void select(Object owner, void Function(int dir) turn) {
    final changed = _owner != owner;
    _owner = owner;
    _turn = turn;
    keepAlive();
    if (changed) notifyListeners();
  }

  /// Deselects (only [owner], when given). [notify] false: the knobs are being rebuilt or removed anyway
  /// (a changed layout, a knob going away), so none is told; telling them then is not allowed.
  void clear([Object? owner, bool notify = true]) {
    if (_owner == null || (owner != null && owner != _owner)) return;
    _timer?.cancel();
    _owner = null;
    _turn = null;
    if (notify) notifyListeners();
  }

  void keepAlive() {
    _timer?.cancel();
    if (_owner == null) return;
    if (options.holdSeconds > 0) _timer = Timer(Duration(seconds: options.holdSeconds), clear);
  }

  void turn(int dir) {
    _turn?.call(dir);
    keepAlive();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }
}

/// A drag that turns a knob: up or right turns right, down or left turns left, one click per [knobStep]
/// pixels. It follows the direction it first moved in (up/down or left/right), so a diagonal neither
/// cancels out nor turns faster.
class _TurnDrag {
  _TurnDrag(this.start, this.time);
  final Offset start;
  final Duration time;
  bool? _vertical;
  int _steps = 0;

  /// Moved past the slop (a turn, not a tap).
  bool get moved => _vertical != null;

  /// Clicks to send now for the finger at [at]: positive right, negative left.
  int move(Offset at) {
    final dy = start.dy - at.dy, dx = at.dx - start.dx;
    if (_vertical == null) {
      if (math.max(dy.abs(), dx.abs()) < 8) return 0;
      _vertical = dy.abs() >= dx.abs();
    }
    final steps = ((_vertical! ? dy : dx) / knobStep).truncate();
    final n = steps - _steps;
    _steps = steps;
    return n;
  }
}

/// Over a whole layout: while a knob is selected, a drag that starts anywhere but on a key or knob turns it.
class KnobDragArea extends StatefulWidget {
  const KnobDragArea({super.key, required this.selection, required this.child});
  final KnobSelection selection;
  final Widget child;

  @override
  State<KnobDragArea> createState() => _KnobDragAreaState();
}

class _KnobDragAreaState extends State<KnobDragArea> {
  int? _pointer;
  _TurnDrag? _drag;

  @override
  void didUpdateWidget(KnobDragArea old) {
    super.didUpdateWidget(old);
    if (old.selection == widget.selection) return;
    old.selection.dragging = false;
    widget.selection.dragging = _pointer != null;
  }

  @override
  void dispose() {
    widget.selection.dragging = false;
    super.dispose();
  }

  void _down(PointerDownEvent e) {
    if (_pointer != null || !widget.selection.active || widget.selection.knobTouches > 0 || ControlTouches.has(e.pointer)) return;
    if (e.kind == PointerDeviceKind.mouse && e.buttons != kPrimaryMouseButton) return;
    if (OverlayGesture.of(context)?.twoFingers(e) ?? false) return;
    _pointer = e.pointer;
    widget.selection.dragging = true;
    _drag = _TurnDrag(e.position, e.timeStamp);
    widget.selection.keepAlive();
  }

  void _move(PointerMoveEvent e) {
    final drag = _drag;
    if (e.pointer != _pointer || drag == null || !widget.selection.options.dragAnywhere) return;
    if (ControlTouches.ended(e.pointer)) return;
    if (widget.selection.knobTouches > 0) return; // a finger on a knob turns it: this one does not
    final wasMoved = drag.moved;
    final n = drag.move(e.position);
    if (drag.moved && !wasMoved) ControlTouches.takeLater(e.pointer); // a turn, not a tap for the overlay
    for (var i = 0; i < n.abs(); i++) {
      widget.selection.turn(n.sign);
    }
  }

  void _up(PointerUpEvent e) {
    final drag = _drag;
    if (e.pointer != _pointer || drag == null) return;
    _pointer = null;
    widget.selection.dragging = false;
    _drag = null;
    // Kept until a tap elsewhere: a short tap on an empty part of the layout deselects.
    final sel = widget.selection;
    if (!drag.moved && !ControlTouches.ended(e.pointer) && sel.options.holdSeconds == 0 && (e.position - drag.start).distance < 20 && e.timeStamp - drag.time < const Duration(milliseconds: 350)) {
      sel.clear();
    }
  }

  // Cancelled by the system (palm rejection, a system gesture): nothing happened.
  void _cancel(PointerCancelEvent e) {
    if (e.pointer != _pointer) return;
    _pointer = null;
    widget.selection.dragging = false;
    _drag = null;
  }

  @override
  Widget build(BuildContext context) => Listener(
        behavior: HitTestBehavior.opaque,
        onPointerDown: _down,
        onPointerMove: _move,
        onPointerUp: _up,
        onPointerCancel: _cancel,
        child: widget.child,
      );
}

/// A knob item: sends its rings' events when turned and its push event on a long press.
class KnobItem extends StatefulWidget {
  const KnobItem({super.key, required this.options, this.onPress, this.selection, this.face});
  final Map<String, dynamic> options;
  /// The events of one click or push.
  final void Function(List<String> events)? onPress;

  /// In a layout: a tap selects the knob, and drags anywhere on the layout turn it (null: tap switches rings).
  final KnobSelection? selection;

  /// Drawn in place of the bezel knob: a component draws its own.
  final CustomPainter Function({required bool pushed, required bool selected, required String? ring})? face;

  @override
  State<KnobItem> createState() => _KnobItemState();
}

class _KnobItemState extends State<KnobItem> {
  String _ring = 'outer';
  double _outer = 0, _inner = 0;
  bool _pushed = false;
  // The current touch (only the first finger counts): where it started, clicks sent so far, and what it became.
  int? _pointer;
  _TurnDrag? _drag;
  bool _didPush = false;
  Timer? _hold;

  Map<String, dynamic> get _o => widget.options;
  bool get _dual => _o['inner'] is Map;

  @override
  void initState() {
    super.initState();
    widget.selection?.addListener(_selectionChanged);
  }

  @override
  void didUpdateWidget(KnobItem old) {
    super.didUpdateWidget(old);
    if (old.selection != widget.selection) {
      old.selection?.removeListener(_selectionChanged);
      old.selection?.clear(this, false);
      if (_pointer != null) {
        old.selection?.knobTouches--;
        widget.selection?.knobTouches++;
      }
      widget.selection?.addListener(_selectionChanged);
    }
  }

  @override
  void dispose() {
    _hold?.cancel();
    widget.selection?.removeListener(_selectionChanged);
    widget.selection?.clear(this, false); // no other knob looks different: none needs telling
    if (_pointer != null) widget.selection?.knobTouches--;
    _pointer = null; // the finger still on it turns nothing more: its moves and its "up" still come here
    _drag = null;
    super.dispose();
  }

  void _selectionChanged() {
    if (mounted) setState(() {});
  }

  bool get _selected => widget.selection?.isSelected(this) ?? false;

  void _send(Object? events) {
    final list = eventsOf(events);
    if (list.isNotEmpty) widget.onPress?.call(list);
  }

  void _turn(int dir) {
    final inner = _ring == 'inner' && _dual;
    final r = (inner ? _o['inner'] : _o['outer']) as Map?;
    _send(r?[dir > 0 ? 'inc' : 'dec']);
    setState(() => inner ? _inner += dir * math.pi / 12 : _outer += dir * math.pi / 12);
  }

  void _down(PointerDownEvent e) {
    ControlTouches.take(e); // turning or tapping it is not the screen's double tap
    if (_pointer != null) return; // a second finger
    if (e.kind == PointerDeviceKind.mouse && e.buttons != kPrimaryMouseButton) return; // right-click: the overlay, not the knob
    _pointer = e.pointer;
    widget.selection?.knobTouches++;
    final drag = _drag = _TurnDrag(e.position, e.timeStamp);
    _didPush = false;
    _hold?.cancel();
    _hold = Timer(_longPress, () {
      final push = eventsOf(_o['push']);
      if (drag.moved || push.isEmpty || !mounted) return;
      _didPush = true;
      _send(push);
      setState(() => _pushed = true);
      Timer(const Duration(milliseconds: 200), () => mounted ? setState(() => _pushed = false) : null);
    });
  }

  void _move(PointerMoveEvent e) {
    final drag = _drag;
    if (e.pointer != _pointer || drag == null || _didPush) return;
    final wasMoved = drag.moved;
    final n = drag.move(e.position);
    if (!drag.moved) return;
    if (!wasMoved) {
      widget.selection?.select(this, _turn); // turning it on the knob selects it too
      _hold?.cancel();
    }
    widget.selection?.keepAlive();
    for (var i = 0; i < n.abs(); i++) {
      _turn(n.sign);
    }
  }

  void _up(PointerUpEvent e) {
    final drag = _drag;
    if (e.pointer != _pointer) return;
    _pointer = null;
    widget.selection?.knobTouches--;
    _drag = null;
    _hold?.cancel();
    if (drag != null && !drag.moved && !_didPush) _tap();
  }

  // Cancelled by the system (palm rejection, a system gesture): not a tap.
  void _cancel(PointerCancelEvent e) {
    if (e.pointer != _pointer) return;
    _pointer = null;
    widget.selection?.knobTouches--;
    _drag = null;
    _hold?.cancel();
  }

  void _tap() {
    final sel = widget.selection;
    if (sel == null) {
      if (_dual) setState(() => _ring = _ring == 'inner' ? 'outer' : 'inner');
    } else if (!sel.isSelected(this)) {
      sel.select(this, _turn);
    } else if (_dual) {
      setState(() => _ring = _ring == 'inner' ? 'outer' : 'inner');
      sel.keepAlive();
    } else if (sel.options.tapDeselects) {
      sel.clear(this);
    } else {
      sel.keepAlive();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      onPointerDown: _down,
      onPointerMove: _move,
      onPointerUp: _up,
      onPointerCancel: _cancel,
      onPointerSignal: (e) {
        if (e is PointerScrollEvent) _turn(e.scrollDelta.dy < 0 ? 1 : -1);
      },
      // Takes drags, so turning a knob scrolls nothing.
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {},
        onVerticalDragStart: (_) {},
        onHorizontalDragStart: (_) {},
        child: CustomPaint(painter: widget.face?.call(pushed: _pushed, selected: _selected, ring: _dual ? _ring : null) ?? KnobPainter(_o, ring: _ring, outer: _outer, inner: _inner, pushed: _pushed, selected: _selected), size: Size.infinite),
      ),
    );
  }
}
