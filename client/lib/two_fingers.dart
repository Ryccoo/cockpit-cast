// Two fingers on a screen (overlay_gesture.dart). A tap with two fingers opens the overlay bar, the same
// everywhere: on glass, on layouts, on a screen that waits. Two fingers that move are a pinch: they zoom the
// display under them, in steps like a mouse wheel (the EFB's maps and charts zoom that way in the sim).
// Neither presses anything in the cockpit. Keys and knobs keep their fingers: with one of those, each finger
// counts for itself.
// The same rules are in host/public/two-fingers.js and screens/src/two_fingers.h: change all three.

import 'dart:math';
import 'dart:ui';

class TwoFingers {
  static const _together = Duration(milliseconds: 350); // the second finger down within this
  static const _maxTap = Duration(seconds: 1); // both up again within this
  static const _slop = 20.0; // moved further: a pinch, not a tap
  static const _step = 1.4; // fingers this much further apart: one step (about what a step does to the EFB's map)
  static const _near = 80.0; // fingers closer than this count as this far apart: a small tremble is no zoom

  final Map<int, ({Offset from, Offset at})> _fingers = {};
  _State _state = _State.none;
  Duration _firstAt = Duration.zero;
  bool _tap = false;
  double _gap = 0;

  /// These fingers are two together (or were, until all are up): they press nothing.
  bool get active => _state == _State.two || _state == _State.lifting || _state == _State.over;

  Iterable<int> get pointers => _fingers.keys;

  /// The place between the two when the second came down.
  Offset middle = Offset.zero;

  /// Would a finger that comes down now (not on a key or knob) make two?
  bool joins(Duration time) => active || (_state == _State.one && _fingers.length == 1 && time - _firstAt < _together);

  /// A finger comes down; [onKey]: on a key or knob. True: it makes two, so the first one lets go now.
  bool down(int id, Offset at, Duration time, {bool onKey = false}) {
    _fingers.remove(id);
    if (_fingers.isEmpty) {
      _state = onKey ? _State.none : _State.one;
      _firstAt = time;
    }
    _fingers[id] = (from: at, at: at);
    if (_fingers.length == 1) return false;
    if (_state == _State.one && !onKey && time - _firstAt < _together) {
      _state = _State.two;
      _tap = true;
      _gap = _apart();
      middle = (_fingers.values.first.at + _fingers.values.last.at) / 2;
      return true;
    }
    _state = active ? _State.over : _State.none;
    return false;
  }

  /// Returns the steps to zoom now: more than 0 in, less than 0 out.
  int move(int id, Offset at) {
    final f = _fingers[id];
    if (f == null) return 0;
    _fingers[id] = (from: f.from, at: at);
    if (_state != _State.two) return 0;
    if ((at - f.from).distance > _slop) _tap = false;
    final now = _apart();
    var n = 0;
    for (; now >= _gap * _step; n++) {
      _gap *= _step;
    }
    for (; now <= _gap / _step; n--) {
      _gap /= _step;
    }
    if (n != 0) _tap = false;
    return n;
  }

  /// True: that was the last finger of a tap with two.
  bool up(int id, Duration time) {
    if (_fingers.remove(id) == null) return false;
    if (_state == _State.two) _state = _State.lifting;
    if (_fingers.isNotEmpty) return false;
    final bar = _state == _State.lifting && _tap && time - _firstAt < _maxTap;
    _state = _State.none;
    return bar;
  }

  /// The system took the finger (a palm, a gesture of its own).
  void cancel(int id) {
    if (_fingers.remove(id) == null) return;
    _state = _fingers.isNotEmpty && active ? _State.over : _State.none;
  }

  double _apart() => max(_near, (_fingers.values.first.at - _fingers.values.last.at).distance);
}

/// none: each finger for itself. one: the first, a second may join. two: both down. lifting: one of them is
/// up. over: no tap and no zoom any more, until all are up.
enum _State { none, one, two, lifting, over }
