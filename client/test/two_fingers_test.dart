// Two fingers on a screen (two_fingers.dart): a tap opens the overlay bar, a pinch zooms.
import 'package:cockpitcast/two_fingers.dart';
import 'package:flutter_test/flutter_test.dart';

Duration ms(int n) => Duration(milliseconds: n);

/// Two fingers at x 100 and 300, 60 ms apart.
TwoFingers both() {
  final two = TwoFingers();
  expect(two.down(1, const Offset(100, 0), ms(0)), false);
  expect(two.down(2, const Offset(300, 0), ms(60)), true);
  expect(two.middle, const Offset(200, 0));
  return two;
}

void main() {
  test('a short tap opens the bar once both are up, in any order', () {
    for (final (first, last) in [(1, 2), (2, 1)]) {
      final two = both();
      expect(two.move(1, const Offset(112, 0)), 0);
      expect(two.up(first, ms(150)), false);
      expect(two.up(last, ms(180)), true);
      expect(two.active, false);
    }
  });

  test('fingers that move are a pinch: steps in and out, never the bar', () {
    var two = both();
    expect([two.move(2, const Offset(380, 0)), two.move(2, const Offset(381, 0)), two.move(2, const Offset(500, 0)), two.move(2, const Offset(300, 0))], [1, 0, 1, -2]);
    expect([two.up(1, ms(300)), two.up(2, ms(300))], [false, false]);
    two = both(); // both the same way: no zoom, and no tap either
    expect([two.move(1, const Offset(130, 0)), two.move(2, const Offset(330, 0))], [0, 0]);
    expect([two.up(1, ms(300)), two.up(2, ms(300))], [false, false]);
  });

  test('fingers close together do not zoom when they tremble', () {
    final two = TwoFingers()
      ..down(1, const Offset(100, 0), ms(0))
      ..down(2, const Offset(130, 0), ms(20));
    expect([two.move(2, const Offset(145, 0)), two.move(1, const Offset(95, 0))], [0, 0]);
    two.up(1, ms(200));
    expect(two.up(2, ms(200)), true);
  });

  test('no bar: too slow, a third finger, another finger while they lift, or one the system took', () {
    final late = TwoFingers()..down(1, Offset.zero, ms(0));
    expect(late.down(2, const Offset(200, 0), ms(350)), false);
    expect(late.active, false);
    expect([late.up(1, ms(400)), late.up(2, ms(400))], [false, false]);

    final slow = both();
    expect([slow.up(1, ms(1100)), slow.up(2, ms(1100))], [false, false]);

    final third = both()..down(3, const Offset(500, 0), ms(90));
    expect(third.move(2, const Offset(900, 0)), 0);
    expect([third.up(1, ms(150)), third.up(2, ms(150)), third.active, third.up(3, ms(150)), third.active], [false, false, true, false, false]);

    final again = both()..up(1, ms(150));
    again.down(3, const Offset(500, 0), ms(160));
    expect([again.up(2, ms(180)), again.up(3, ms(190))], [false, false]);

    final taken = both()..cancel(1);
    expect([taken.active, taken.up(2, ms(150)), taken.active], [true, false, false]);
  });

  test('a finger on a key or knob, first or second: each finger counts for itself', () {
    for (final first in [true, false]) {
      final two = TwoFingers()..down(1, Offset.zero, ms(0), onKey: first);
      expect(two.down(2, const Offset(200, 0), ms(40), onKey: !first), false);
      expect(two.down(3, const Offset(300, 0), ms(60)), false);
      expect([two.active, two.move(2, const Offset(900, 0))], [false, 0]);
    }
  });
}
