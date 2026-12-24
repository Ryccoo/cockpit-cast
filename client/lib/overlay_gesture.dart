// How the screen's overlay bar (status, back) opens: a tap with two fingers (two_fingers.dart) or a
// right-click, the same everywhere. A double tap opens it too, for touch screens that feel one finger only, but
// not on a display that takes touches (touch_area.dart): there it is two taps for the cockpit. Keys and knobs
// mark the touches they take (ControlTouches.take), so pressing a key twice fast presses it twice and nothing
// else. Two fingers that move zoom the display under them. Nothing is drawn while touching.

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import 'two_fingers.dart';

/// Touches that went down on a key or knob, or that the cockpit gets: the double tap ignores them.
abstract final class ControlTouches {
  static final Set<int> _pointers = {}, _keys = {}, _ended = {};

  /// A key or knob calls this from its own onPointerDown (which runs before the screen's).
  static void take(PointerDownEvent e) {
    _pointers.add(e.pointer);
    _keys.add(e.pointer);
  }

  /// A touch that is no tap for the overlay bar: it goes to the cockpit, or became a knob turn after it went down.
  static void takeLater(int pointer) => _pointers.add(pointer);

  /// Did this touch go to a key or knob (or turn a selected knob)? Asked before the screen's handler.
  static bool has(int pointer) => _pointers.contains(pointer);

  /// These fingers are two together: they turn no knob any more either.
  static void end(Iterable<int> pointers) {
    _pointers.addAll(pointers);
    _ended.addAll(pointers);
  }

  static bool ended(int pointer) => _ended.contains(pointer);

  static bool _taken(int pointer) {
    _ended.remove(pointer);
    _keys.remove(pointer);
    return _pointers.remove(pointer);
  }
}

/// Something on the screen that fingers use, and that two fingers may zoom ([TouchArea]).
abstract interface class TwoFingerTarget {
  /// Two fingers are down: what the first one started ends, without a click.
  void letGo();

  /// Zooms what is at [middle] (global) by the steps it is called with; null when that is not here.
  void Function(int steps)? zoomAt(Offset middle);
}

class OverlayGesture extends StatefulWidget {
  const OverlayGesture({super.key, required this.onToggle, required this.child});
  final VoidCallback onToggle;
  final Widget child;

  /// The screen around [context].
  static OverlayGestureState? of(BuildContext context) => context.findAncestorStateOfType<OverlayGestureState>();

  @override
  State<OverlayGesture> createState() => OverlayGestureState();
}

class OverlayGestureState extends State<OverlayGesture> {
  final TwoFingers _two = TwoFingers();
  void Function(int steps)? _zoom; // what is under the two fingers

  final Set<TwoFingerTarget> targets = {};

  /// Is this finger one of two together? What is on the screen hears of it first, so it asks before it presses.
  bool twoFingers(PointerDownEvent e) => e.kind == PointerDeviceKind.touch && _two.joins(e.timeStamp);

  static const _maxTap = Duration(milliseconds: 350); // longer is a hold, not a tap
  static const _between = Duration(milliseconds: 400); // from the first tap's end to the second's
  static const _slop = 20.0; // moved further: not a tap
  static const _near = 60.0; // the second tap this close to the first

  int? _pointer; // the touch that may become a tap
  Offset _downAt = Offset.zero;
  Duration _downTime = Duration.zero;
  Offset? _lastTap;
  Duration _lastTapTime = Duration.zero;

  void _reset() {
    _pointer = null;
    _lastTap = null;
  }

  void _down(PointerDownEvent e) {
    final onKey = ControlTouches._keys.contains(e.pointer), taken = ControlTouches._taken(e.pointer);
    if (e.kind == PointerDeviceKind.touch) {
      if (_two.down(e.pointer, e.position, e.timeStamp, onKey: onKey)) {
        ControlTouches.end(_two.pointers);
        _zoom = null;
        for (final t in targets) {
          t.letGo();
          _zoom = t.zoomAt(_two.middle) ?? _zoom; // the last one lies on top
        }
      }
      if (_two.active) {
        _reset();
        return;
      }
    }
    if (e.kind == PointerDeviceKind.mouse && (e.buttons & kSecondaryMouseButton) != 0) {
      _reset();
      widget.onToggle();
      return;
    }
    // On a key or knob, or a second finger: no double tap.
    if (taken || _pointer != null || (e.kind == PointerDeviceKind.mouse && (e.buttons & kPrimaryMouseButton) == 0)) {
      _reset();
      return;
    }
    _pointer = e.pointer;
    _downAt = e.position;
    _downTime = e.timeStamp;
  }

  void _move(PointerMoveEvent e) {
    final steps = _two.move(e.pointer, e.position);
    if (steps != 0) _zoom?.call(steps);
    if (e.pointer == _pointer && (e.position - _downAt).distance > _slop) _reset();
  }

  void _up(PointerUpEvent e) {
    final turned = ControlTouches._taken(e.pointer);
    if (_two.up(e.pointer, e.timeStamp)) widget.onToggle();
    if (e.pointer != _pointer) return;
    _pointer = null;
    if (turned) {
      _lastTap = null; // it turned a selected knob
      return;
    }
    if (e.timeStamp - _downTime > _maxTap) {
      _lastTap = null;
      return;
    }
    final last = _lastTap;
    if (last != null && _downTime - _lastTapTime <= _between && (e.position - last).distance <= _near) {
      _lastTap = null;
      widget.onToggle();
    } else {
      _lastTap = e.position;
      _lastTapTime = e.timeStamp;
    }
  }

  @override
  Widget build(BuildContext context) => Listener(
        behavior: HitTestBehavior.opaque,
        onPointerDown: _down,
        onPointerMove: _move,
        onPointerUp: _up,
        onPointerCancel: (e) {
          ControlTouches._taken(e.pointer);
          _two.cancel(e.pointer);
          if (e.pointer == _pointer) _reset();
        },
        child: widget.child,
      );
}
