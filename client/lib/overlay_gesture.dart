// How the screen's overlay bar (status, back) opens: a double tap on anything that is not a key or knob,
// or a right-click. Keys and knobs mark the touches they take (ControlTouches.take), so pressing a key twice
// fast presses it twice and nothing else. Nothing is drawn while touching.

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

/// Touches that went down on a key or knob: the double tap ignores them.
abstract final class ControlTouches {
  static final Set<int> _pointers = {};

  /// A key or knob calls this from its own onPointerDown (which runs before the screen's).
  static void take(PointerDownEvent e) => _pointers.add(e.pointer);

  /// A touch that became a knob turn after it went down (a drag for a selected knob).
  static void takeLater(int pointer) => _pointers.add(pointer);

  /// Did this touch go to a key or knob (or turn a selected knob)? Asked before the screen's handler.
  static bool has(int pointer) => _pointers.contains(pointer);

  static bool _taken(int pointer) => _pointers.remove(pointer);
}

class OverlayGesture extends StatefulWidget {
  const OverlayGesture({super.key, required this.onToggle, required this.child});
  final VoidCallback onToggle;
  final Widget child;

  @override
  State<OverlayGesture> createState() => _OverlayGestureState();
}

class _OverlayGestureState extends State<OverlayGesture> {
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
    final taken = ControlTouches._taken(e.pointer);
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
    if (e.pointer == _pointer && (e.position - _downAt).distance > _slop) _reset();
  }

  void _up(PointerUpEvent e) {
    final turned = ControlTouches._taken(e.pointer);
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
          if (e.pointer == _pointer) _reset();
        },
        child: widget.child,
      );
}
