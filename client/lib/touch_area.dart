// A finger on a display that takes touches (the G3000's touch controllers, the sim's EFB): its place within
// the display goes to the host, which passes it to the cockpit like the mouse there. Two fingers there open the
// overlay bar or zoom (overlay_gesture.dart), and press nothing.

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import 'host_connection.dart';
import 'overlay_gesture.dart';

typedef TouchSender = void Function(String display, String kind, Offset at);
typedef ZoomSender = void Function(String display, int steps, Offset at);

class TouchArea extends StatefulWidget {
  const TouchArea({super.key, required this.feed, required this.onTouch, required this.onZoom, required this.canPress, this.turnsKnob, this.crop, this.fit = BoxFit.contain, required this.child});
  final DisplayFeed feed;
  final TouchSender onTouch;
  final ZoomSender onZoom;

  /// Would a touch reach the cockpit? When not, a double tap still opens the overlay bar.
  final bool canPress;

  /// Would a drag that starts now turn the selected knob ([KnobDragArea])? Then a finger here is a tap in
  /// the cockpit only once it comes up without a drag.
  final bool Function()? turnsKnob;

  /// The part of the display shown and how it is fitted, as in [GlassItemView].
  final Rect? crop;
  final BoxFit fit;
  final Widget child;

  @override
  State<TouchArea> createState() => _TouchAreaState();
}

class _TouchAreaState extends State<TouchArea> implements TwoFingerTarget {
  static const _slop = 20.0; // moved further: not a tap
  static const _moveEvery = Duration(milliseconds: 25);

  int? _pointer; // the finger that is down in the cockpit
  int? _later; // a finger that turns the selected knob if it moves, else a tap
  Offset _laterAt = Offset.zero;

  /// Which area has a finger on a display: one at a time, also when a layout shows the display twice.
  static final Map<String, _TouchAreaState> _held = {};

  OverlayGestureState? _screen;
  String _display = '';
  TouchSender? _send; // where its "down" went
  Offset _last = Offset.zero;
  Duration _sentTime = Duration.zero;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _screen?.targets.remove(this);
    _screen = OverlayGesture.of(context)?..targets.add(this);
  }

  @override
  void didUpdateWidget(TouchArea old) {
    super.didUpdateWidget(old);
    if (old.feed.id != widget.feed.id) letGo();
  }

  @override
  void dispose() {
    _screen?.targets.remove(this);
    letGo(); // the finger's "up" still comes here
    super.dispose();
  }

  @override
  void letGo() {
    _later = null;
    _cancel();
  }

  @override
  void Function(int steps)? zoomAt(Offset middle) {
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.hasSize) return null;
    final p = box.globalToLocal(middle), at = _at(p, clamp: true), display = widget.feed.id;
    if (at == null || !box.size.contains(p)) return null;
    return (steps) {
      if (mounted && widget.feed.id == display) widget.onZoom(display, steps.clamp(-10, 10), at);
    };
  }

  /// The mouse wheel does here what it does on the display in the cockpit: maps zoom, lists scroll.
  void _wheel(PointerSignalEvent e) {
    if (e is! PointerScrollEvent || e.scrollDelta.dy == 0) return;
    final at = _at(e.localPosition);
    if (at != null) widget.onZoom(widget.feed.id, e.scrollDelta.dy < 0 ? 1 : -1, at);
  }

  void _out(String kind) {
    if (kind == 'down') {
      _held[_display] = this;
    } else if (kind != 'move' && _held[_display] == this) {
      _held.remove(_display);
    }
    _send?.call(_display, kind, _last);
  }

  bool get _elsewhere => (_held[widget.feed.id] ?? this) != this;

  void _cancel() {
    if (_pointer == null) return;
    _pointer = null;
    _out('cancel');
  }

  /// A place in the widget as fractions of the display; null on the black bars, or without a picture.
  Offset? _at(Offset p, {bool clamp = false}) {
    final size = context.size;
    final iw = widget.feed.width.toDouble(), ih = widget.feed.height.toDouble();
    if (size == null || size.isEmpty || iw <= 0 || ih <= 0) return null;
    final c = widget.crop ?? const Rect.fromLTWH(0, 0, 1, 1);
    final src = Rect.fromLTWH(c.left * iw, c.top * ih, c.width * iw, c.height * ih);
    final fitted = applyBoxFit(widget.fit, src.size, size);
    final dst = Alignment.center.inscribe(fitted.destination, Offset.zero & size);
    final from = Alignment.center.inscribe(fitted.source, src);
    if (!clamp && !dst.contains(p)) return null;
    final fx = ((p.dx - dst.left) / dst.width).clamp(0.0, 1.0), fy = ((p.dy - dst.top) / dst.height).clamp(0.0, 1.0);
    return Offset(((from.left + fx * from.width) / iw).clamp(0.0, 1.0), ((from.top + fy * from.height) / ih).clamp(0.0, 1.0));
  }

  void _down(PointerDownEvent e) {
    if (e.kind == PointerDeviceKind.mouse && e.buttons != kPrimaryMouseButton) return; // right-click: the overlay bar
    if (_screen?.twoFingers(e) ?? false) return;
    if (_pointer != null || _later != null || _elsewhere) {
      if (widget.canPress) ControlTouches.takeLater(e.pointer);
      return;
    }
    final at = _at(e.localPosition);
    if (at == null) return;
    _display = widget.feed.id;
    _send = widget.onTouch;
    _last = at;
    _sentTime = e.timeStamp;
    if (widget.turnsKnob?.call() ?? false) {
      _later = e.pointer;
      _laterAt = e.localPosition;
      return;
    }
    if (widget.canPress) ControlTouches.takeLater(e.pointer); // tapping twice fast is not the screen's double tap
    _pointer = e.pointer;
    _out('down');
  }

  void _move(PointerMoveEvent e) {
    // A turn or a swipe, not a tap, also when another finger is the one that turns the knob.
    if (e.pointer == _later && (e.localPosition - _laterAt).distance > _slop) _later = null;
    if (e.pointer != _pointer) return;
    _last = _at(e.localPosition, clamp: true) ?? _last;
    if (e.timeStamp - _sentTime < _moveEvery) return;
    _sentTime = e.timeStamp;
    _out('move');
  }

  void _up(PointerUpEvent e) {
    if (e.pointer == _later) {
      _later = null;
      if (ControlTouches.has(e.pointer) || _elsewhere) return; // it turned the knob
      if (widget.canPress) ControlTouches.takeLater(e.pointer);
      _out('down');
      _out('up');
      return;
    }
    if (e.pointer != _pointer) return;
    _last = _at(e.localPosition, clamp: true) ?? _last;
    _pointer = null;
    _out('up');
  }

  @override
  Widget build(BuildContext context) => Listener(
        behavior: HitTestBehavior.opaque,
        onPointerDown: _down,
        onPointerMove: _move,
        onPointerUp: _up,
        onPointerSignal: _wheel,
        onPointerCancel: (e) {
          if (e.pointer == _later) _later = null;
          if (e.pointer == _pointer) _cancel();
        },
        child: widget.child,
      );
}
