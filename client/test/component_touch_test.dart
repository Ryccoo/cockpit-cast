// The touch areas of components (components.dart): what a finger sends, and that nothing stays held or repeats
// when it ends in another way than by lifting.
import 'package:cockpitcast/bezel.dart';
import 'package:cockpitcast/components.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/host_connection.dart';
import 'package:cockpitcast/layout_view.dart';
import 'package:cockpitcast/overlay_gesture.dart';
import 'package:cockpitcast/protocol.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

const ms = Duration(milliseconds: 1);

/// A layout of 800x400 with one component of 200x100 in it, at (100, 100), drawn twice as large as it is.
class Panel {
  Panel(this.tester, this.areas);
  final WidgetTester tester;
  List<Map<String, dynamic>> areas;
  final List<String> sent = [];
  final GaugeValues values = GaugeValues();
  int bars = 0, drops = 0;
  List<LayoutGauge> others = [];
  bool gone = false;

  Future<void> show() => tester.pumpWidget(MaterialApp(
        home: OverlayGesture(
          onToggle: () => bars++,
          child: LayoutView(
            layout: GaugeLayout(id: 'l', name: 'l', width: 800, height: 600, gauges: [
              ...others,
              if (!gone)
                LayoutGauge(id: 'c', type: 'component', x: 100, y: 100, w: 400, h: 200, options: {
                  'component': 'panel',
                  'def': {'width': 200, 'height': 100, 'parts': const [], 'areas': areas},
                }),
            ]),
            values: values,
            onPress: sent.addAll,
            onHold: (id, down, up) => sent.add('hold ${id.split('/').skip(1).join('/')} $down $up'),
            onRelease: (id) => sent.add('release ${id.split('/').skip(1).join('/')}'),
            drops: drops,
            canPress: true,
          ),
        ),
      ));

  /// A place in the component on the screen.
  Offset at(double x, double y) => Offset(100 + x * 2, 100 + y * 2);

  /// What was sent since the last time.
  List<String> take() {
    final s = [...sent];
    sent.clear();
    return s;
  }
}

Future<Panel> show(WidgetTester tester, List<Map<String, dynamic>> areas) async {
  final p = Panel(tester, areas);
  await p.show();
  return p;
}

Map<String, dynamic> area(String type, Map<String, dynamic> more, {double x = 0, double y = 0, double w = 100, double h = 100}) => {'type': type, 'x': x, 'y': y, 'w': w, 'h': h, ...more};
final hold = area('press', {'events': ['DOWN'], 'release': ['UP']});
final repeats = area('press', {'events': ['MORE'], 'repeat': 100});
final slider = area('slide', {'events': ['K:SET:{}'], 'value': 'lever', 'min': 0, 'max': 1000, 'step': 1});

void main() {
  group('press', () {
    testWidgets('sends its events at once, one press each, and nothing when let go', (tester) async {
      final p = await show(tester, [area('press', {'events': ['A', 'B']})]);
      final g = await tester.startGesture(p.at(50, 50));
      expect(p.take(), ['A', 'B']);
      await tester.pump(const Duration(seconds: 2));
      await g.up();
      expect(p.take(), isEmpty);
    });

    testWidgets('beside the areas a finger does nothing', (tester) async {
      final p = await show(tester, [area('press', {'events': ['A']})]);
      await tester.tapAt(p.at(150, 50));
      expect(p.take(), isEmpty);
    });

    testWidgets('repeats while held, after 400 ms; a cancelled finger ends it', (tester) async {
      final p = await show(tester, [repeats]);
      final g = await tester.startGesture(p.at(50, 50));
      await tester.pump(ms * 499);
      expect(p.take(), ['MORE']);
      await tester.pump(ms * 1);
      await tester.pump(ms * 200);
      expect(p.take(), ['MORE', 'MORE', 'MORE']);
      await g.cancel();
      await tester.pump(const Duration(seconds: 2));
      expect(p.take(), isEmpty);
    });

    testWidgets('lifted before the first repeat: once', (tester) async {
      final p = await show(tester, [repeats]);
      final g = await tester.startGesture(p.at(50, 50));
      await tester.pump(ms * 300);
      await g.up();
      await tester.pump(const Duration(seconds: 2));
      expect(p.take(), ['MORE']);
    });

    testWidgets('held down and let go: hold, then release, also when the system takes the finger', (tester) async {
      final p = await show(tester, [area('press', {'events': ['A']}), hold]);
      final g = await tester.startGesture(p.at(50, 50));
      await tester.pump(const Duration(seconds: 1));
      expect(p.take(), ['hold c/1 [DOWN] [UP]']);
      await g.up();
      expect(p.take(), ['release c/1']);
      final h = await tester.startGesture(p.at(50, 50));
      await h.cancel();
      expect(p.take(), ['hold c/1 [DOWN] [UP]', 'release c/1']);
    });

    testWidgets('a second finger on it presses nothing and does not let go; one on another area counts', (tester) async {
      final p = await show(tester, [hold, area('press', {'events': ['B']}, x: 100)]);
      final a = await tester.startGesture(p.at(50, 50), pointer: 1);
      final b = await tester.startGesture(p.at(60, 50), pointer: 2);
      final c = await tester.startGesture(p.at(150, 50), pointer: 3);
      expect(p.take(), ['hold c/0 [DOWN] [UP]', 'B']);
      await b.up();
      await c.up();
      expect(p.take(), isEmpty);
      await a.up();
      expect(p.take(), ['release c/0']);
      await tester.pump(const Duration(seconds: 1));
      expect(p.bars, 0, reason: 'fingers on controls do not open the overlay bar');
    });

    testWidgets('twice fast is two presses, not the double tap that opens the overlay bar', (tester) async {
      final p = await show(tester, [area('press', {'events': ['A']})]);
      await tester.tapAt(p.at(50, 50));
      await tester.pump(ms * 100);
      await tester.tapAt(p.at(50, 50));
      await tester.pump(ms * 500);
      expect((p.take().length, p.bars), (2, 0));
    });

    testWidgets('a right-click opens the overlay bar and presses nothing', (tester) async {
      final p = await show(tester, [hold]);
      final g = await tester.startGesture(p.at(50, 50), kind: PointerDeviceKind.mouse, buttons: kSecondaryMouseButton);
      await g.up();
      expect((p.take().length, p.bars), (0, 1));
    });
  });

  group('held while something changes:', () {
    Future<TestGesture> held(WidgetTester tester, Panel p) async {
      final g = await tester.startGesture(p.at(50, 50));
      await tester.pump();
      p.take();
      return g;
    }

    testWidgets('the layout changes: let go, and the finger does nothing more', (tester) async {
      final p = await show(tester, [hold]);
      final g = await held(tester, p);
      p.areas = [area('press', {'events': ['OTHER'], 'release': ['OTHER_UP']})];
      await p.show();
      expect(p.take(), ['release c/0']);
      await g.moveBy(const Offset(0, 5));
      await g.up();
      expect(p.take(), isEmpty);
      await tester.tapAt(p.at(50, 50));
      expect(p.take(), ['hold c/0 [OTHER] [OTHER_UP]', 'release c/0']);
    });

    testWidgets('the component is taken away: let go', (tester) async {
      final p = await show(tester, [hold]);
      final g = await held(tester, p);
      p.gone = true;
      await p.show();
      expect(p.take(), ['release c/0']);
      await g.up();
      expect(p.take(), isEmpty);
    });

    testWidgets('the same layout comes again (another one was saved): still held', (tester) async {
      final p = await show(tester, [hold]);
      final g = await held(tester, p);
      await p.show();
      expect(p.take(), isEmpty);
      await g.up();
      expect(p.take(), ['release c/0']);
    });

    testWidgets('the connection is lost: a repeat ends, also when it comes back before the finger is up', (tester) async {
      final p = await show(tester, [repeats]);
      final g = await tester.startGesture(p.at(50, 50));
      await tester.pump(ms * 500);
      p.take();
      p.drops++;
      await p.show();
      await tester.pump(const Duration(seconds: 2));
      expect(p.take(), isEmpty);
      await g.up();
      await tester.tapAt(p.at(50, 50));
      expect(p.take(), ['MORE'], reason: 'the next finger counts again');
      await tester.pump(ms * 200);
    });

    testWidgets('the layout changes while a finger turns a knob: no error, it turns nothing more', (tester) async {
      final p = await show(tester, [area('turn', {'inc': ['INC'], 'dec': ['DEC']})]);
      final g = await tester.startGesture(p.at(50, 50));
      await g.moveBy(const Offset(0, -(knobStep + 2)));
      expect(p.take(), ['INC']);
      p.areas = [area('turn', {'inc': ['OTHER'], 'dec': ['DEC']})];
      await p.show();
      await g.moveBy(const Offset(0, -knobStep * 3));
      await g.up();
      await tester.pump(const Duration(seconds: 1));
      expect(tester.takeException(), isNull);
      expect(p.take(), isEmpty);
      // Another finger can still select the new one and turn it from anywhere.
      await tester.tapAt(p.at(50, 50));
      await tester.dragFrom(const Offset(700, 500), const Offset(0, -(knobStep + 2)));
      expect(p.take(), ['OTHER']);
      await tester.pump(const Duration(seconds: 6));
    });
  });

  group('choose', () {
    final positions = [
      for (final (i, x) in const [10.0, 50.0, 90.0].indexed) {'value': i, 'x': x, 'y': 50, 'events': ['SET_$i']},
    ];

    testWidgets('the position nearest to the finger, in the component\'s own units', (tester) async {
      final p = await show(tester, [area('choose', {'positions': positions, 'value': 'sel'})]);
      await tester.tapAt(p.at(80, 90));
      await tester.tapAt(p.at(5, 5));
      expect(p.take(), ['SET_2', 'SET_0']);
      await tester.pump(const Duration(seconds: 1));
    });

    testWidgets('next goes on from the value last told, not from one on the way to it', (tester) async {
      final p = await show(tester, [area('choose', {'positions': positions, 'value': 'sel', 'tap': 'next'})]);
      p.values
        ..setVars(['sel'])
        ..push([0]);
      await tester.runAsync(() => Future<void>.delayed(ms * 250));
      p.values.push([1]); // drawn between 0 and 1 for the next 250 ms
      expect(p.values.between('sel').from, 0);
      await tester.tapAt(p.at(50, 50));
      expect(p.take(), ['SET_2']);
      // Again before the sim told: from the one asked for.
      await tester.pump(ms * 300);
      await tester.tapAt(p.at(50, 50));
      expect(p.take(), ['SET_0']);
      // The sim did not follow: from what it tells.
      await tester.pump(ms * 800);
      await tester.tapAt(p.at(50, 50));
      expect(p.take(), ['SET_2']);
      await tester.pump(const Duration(seconds: 1));
    });

    testWidgets('without a value it remembers its last position', (tester) async {
      final p = await show(tester, [area('choose', {'positions': positions, 'tap': 'next'})]);
      for (var i = 0; i < 4; i++) {
        await tester.tapAt(p.at(50, 50));
        await tester.pump(const Duration(seconds: 1));
      }
      expect(p.take(), ['SET_0', 'SET_1', 'SET_2', 'SET_0']);
    });

    testWidgets('updown at its end sends nothing', (tester) async {
      final p = await show(tester, [area('choose', {'positions': positions, 'value': 'sel', 'tap': 'updown'})]);
      p.values
        ..setVars(['sel'])
        ..push([1]);
      await tester.tapAt(p.at(50, 20));
      await tester.tapAt(p.at(50, 20));
      await tester.tapAt(p.at(50, 80));
      expect(p.take(), ['SET_2', 'SET_1']);
      await tester.pump(const Duration(seconds: 1));
    });

    testWidgets('a lever can be pulled, from one position to the next, without fluttering halfway', (tester) async {
      final p = await show(tester, [area('choose', {'positions': positions, 'value': 'sel'})]);
      final finger = await tester.startGesture(p.at(10, 50));
      await finger.moveTo(p.at(31, 50));
      expect(p.take(), ['SET_0'], reason: 'halfway is not there yet');
      await finger.moveTo(p.at(45, 50));
      await finger.moveTo(p.at(29, 50));
      await finger.moveTo(p.at(40, 50));
      expect(p.take(), ['SET_1'], reason: 'and a finger that shakes sends nothing more');
      await finger.moveTo(p.at(95, 50));
      await finger.up();
      expect(p.take(), ['SET_2']);
      await tester.pump(const Duration(seconds: 1));
    });

    testWidgets('only positions with places can be pulled to', (tester) async {
      final p = await show(tester, [area('choose', {'positions': positions, 'value': 'sel', 'tap': 'next'})]);
      p.values
        ..setVars(['sel'])
        ..push([0]);
      final finger = await tester.startGesture(p.at(10, 50));
      await finger.moveTo(p.at(90, 50));
      await finger.up();
      expect(p.take(), hasLength(1));
      await tester.pump(const Duration(seconds: 1));
    });

    testWidgets('under a cover: the first tap opens it, the second switches; switched on it is open', (tester) async {
      final p = await show(tester, [area('choose', {'positions': positions.sublist(0, 2), 'value': 'sel', 'tap': 'next', 'cover': true})]);
      Finder mark() => find.byWidgetPredicate((w) => w is CustomPaint && w.painter.toString().contains('_Mark'));
      p.values.setVars(['sel']);
      Future<void> tell(double v) async {
        p.values.push([v]);
        await tester.pump(const Duration(seconds: 1));
      }
      await tell(0);
      expect(mark(), paintsNothing);
      await tester.tapAt(p.at(50, 50));
      await tester.pump(ms * 200);
      expect(p.take(), isEmpty);
      expect(mark(), paints..rrect(color: const Color(0x4D29CC5C)));
      await tester.tapAt(p.at(50, 50));
      await tester.pump(ms * 200);
      expect(p.take(), ['SET_1']);
      expect(mark(), paintsNothing);
      await tell(1);
      await tester.tapAt(p.at(50, 50));
      expect(p.take(), ['SET_0'], reason: 'off again at once');
      await tell(0);
      await tester.tapAt(p.at(50, 50));
      await tester.pump(const Duration(seconds: 6));
      expect(mark(), paintsNothing, reason: 'after a while it is closed again');
      await tester.tapAt(p.at(50, 50));
      expect(p.take(), isEmpty);
      await tester.pumpWidget(const SizedBox()); // taken away while it is open: no timer stays
    });

    for (final tap in ['next', 'updown', 'nearest']) {
      testWidgets('$tap: nobody knows which one it is in', (tester) async {
        final p = await show(tester, [area('choose', {'positions': positions, 'value': 'sel', 'tap': tap})]);
        p.values
          ..setVars(['sel'])
          ..push([1])
          ..unknown = {'sel'};
        await tester.tapAt(p.at(90, 50));
        expect(p.take(), tap == 'nearest' ? ['SET_2'] : [], reason: 'one that is pointed at can be set all the same');
        await tester.pump(const Duration(seconds: 1));
      });
    }

    testWidgets('no positions: nothing', (tester) async {
      final p = await show(tester, [area('choose', {'positions': []}), area('choose', {}, x: 100)]);
      await tester.tapAt(p.at(50, 50));
      await tester.tapAt(p.at(150, 50));
      expect(p.take(), isEmpty);
    });
  });

  group('slide', () {
    testWidgets('from the value last told, at most every 60 ms, and where the finger left it', (tester) async {
      final p = await show(tester, [slider]);
      p.values
        ..setVars(['lever'])
        ..push([0])
        ..push([500]);
      final g = await tester.startGesture(p.at(50, 50));
      await tester.pump(ms * 100);
      expect(p.take(), isEmpty, reason: 'a finger that does not move sets nothing');
      await g.moveBy(const Offset(0, -20)); // 10 of 100 units up: 100 of 1000
      expect(p.take(), ['K:SET:600']);
      await g.moveBy(const Offset(0, -20));
      await g.moveBy(const Offset(0, -20));
      expect(p.take(), isEmpty);
      await tester.pump(ms * 60);
      expect(p.take(), ['K:SET:800']);
      await g.moveBy(const Offset(0, -10));
      await g.up();
      expect(p.take(), ['K:SET:850']);
      await tester.pump(ms * 200);
      expect(p.take(), isEmpty);
    });

    testWidgets('nobody knows where it is: it does not jump', (tester) async {
      final p = await show(tester, [slider]);
      await tester.dragFrom(p.at(50, 50), const Offset(0, -60));
      p.values
        ..setVars(['lever'])
        ..push([500])
        ..unknown = {'lever'};
      await tester.dragFrom(p.at(50, 50), const Offset(0, -60));
      await tester.pump(const Duration(seconds: 1));
      expect(p.take(), isEmpty);
      p.values.unknown = {};
      await tester.dragFrom(p.at(50, 50), const Offset(0, -60));
      await tester.pump(const Duration(seconds: 1));
      expect(p.take(), isNotEmpty);
    });

    testWidgets('can be taken a little beyond its way, where the handle stands at its end', (tester) async {
      final p = await show(tester, [area('slide', {'events': ['K:SET:{}'], 'value': 'lever', 'min': 0, 'max': 100}, y: 20, w: 40, h: 60)]);
      p.values
        ..setVars(['lever'])
        ..push([0]);
      for (final (y, there) in [(13.0, false), (15.0, true), (85.0, true), (87.0, false)]) {
        final g = await tester.startGesture(p.at(20, y));
        await g.moveBy(const Offset(0, -60)); // 30 of 60 units
        await g.up();
        expect(p.take(), there ? ['K:SET:50'] : isEmpty, reason: '$y');
        await tester.pump(ms * 100);
      }
    });

    testWidgets('a cancelled finger leaves it where it was, and so does a changed layout', (tester) async {
      final p = await show(tester, [slider]);
      p.values
        ..setVars(['lever'])
        ..push([0]);
      final g = await tester.startGesture(p.at(50, 50));
      await g.moveBy(const Offset(0, -20));
      await g.moveBy(const Offset(0, -20));
      await g.cancel();
      expect(p.take(), ['K:SET:100', 'K:SET:200']);
      await tester.pump(ms * 100);
      final h = await tester.startGesture(p.at(50, 50), pointer: 9);
      await h.moveBy(const Offset(0, -20));
      await h.moveBy(const Offset(0, -20));
      p.areas = [hold];
      await p.show();
      expect(p.take(), ['K:SET:100', 'K:SET:200']);
      await h.moveBy(const Offset(0, -20));
      await h.up();
      await tester.pump(ms * 200);
      expect(p.take(), isEmpty);
    });

    testWidgets('without a value it goes on from where it was left', (tester) async {
      final p = await show(tester, [area('slide', {'events': ['B:X:{}'], 'min': 10, 'max': 20}, w: 100, h: 50)]);
      await tester.timedDragFrom(p.at(10, 25), const Offset(100, 0), ms * 200);
      expect(p.take().last, 'B:X:15');
      await tester.timedDragFrom(p.at(10, 25), const Offset(40, 0), ms * 200);
      expect(p.take().last, 'B:X:17');
      await tester.pump(ms * 200);
    });
  });

  group('turn', () {
    testWidgets('one click a step, all events of a click; a long press pushes; the wheel turns', (tester) async {
      final p = await show(tester, [area('turn', {'inc': ['INC', 'INC2'], 'dec': ['DEC'], 'push': ['PUSH']})]);
      await tester.dragFrom(p.at(50, 50), const Offset(0, -(knobStep + 2)));
      expect(p.take(), ['INC', 'INC2']);
      final g = await tester.startGesture(p.at(50, 50));
      await tester.pump(ms * 600);
      await g.up();
      await tester.pump(ms * 300);
      expect(p.take(), ['PUSH']);
      final mouse = TestPointer(7, PointerDeviceKind.mouse)..hover(p.at(50, 50));
      await tester.sendEventToBinding(mouse.scroll(const Offset(0, 20)));
      expect(p.take(), ['DEC']);
      await tester.pump(const Duration(seconds: 6));
    });

    testWidgets('a tap selects it: a drag anywhere turns it; one that starts on another area does not', (tester) async {
      final p = await show(tester, [area('turn', {'inc': ['INC'], 'dec': ['DEC']}), area('press', {'events': ['A']}, x: 100)]);
      await tester.tapAt(p.at(50, 50));
      await tester.dragFrom(const Offset(700, 500), const Offset(0, -(knobStep + 2)));
      expect(p.take(), ['INC']);
      await tester.dragFrom(p.at(150, 50), const Offset(0, -(knobStep + 2)));
      expect(p.take(), ['A']);
      await tester.pump(const Duration(seconds: 6));
      await tester.dragFrom(const Offset(700, 500), const Offset(0, -(knobStep + 2)));
      expect(p.take(), isEmpty, reason: 'deselected 5 s after it was last used');
    });

    testWidgets('the mark on a knob with two rings says which one a drag turns', (tester) async {
      Finder mark() => find.byWidgetPredicate((w) => w is CustomPaint && w.painter.toString().contains('_Mark'));
      const green = Color(0x4D29CC5C);
      final p = await show(tester, [area('turn', {'inc': ['INC'], 'dec': ['DEC'], 'incInner': ['FINE_INC'], 'decInner': ['FINE_DEC']})]);
      expect(mark(), paintsNothing);
      await tester.tapAt(p.at(50, 50));
      await tester.pump();
      final r = tester.getSize(mark()).width / 2;
      expect(mark(), paints..path(color: green, includes: [Offset(r, r * 0.1)], excludes: [Offset(r, r), Offset(r, r * 0.5)]));
      await tester.tapAt(p.at(50, 50));
      await tester.pump();
      expect(mark(), paints..circle(x: r, y: r, radius: r * 0.58, color: green));
      await tester.pump(const Duration(seconds: 6));
      expect(mark(), paintsNothing);
    });

    testWidgets('a second tap switches to the inner ring, when it has one', (tester) async {
      final p = await show(tester, [area('turn', {'inc': ['INC'], 'dec': ['DEC'], 'incInner': ['FINE_INC'], 'decInner': []})]);
      await tester.tapAt(p.at(50, 50));
      await tester.tapAt(p.at(50, 50));
      await tester.dragFrom(p.at(50, 50), const Offset(0, -(knobStep + 2)));
      expect(p.take(), ['FINE_INC']);
      await tester.pump(const Duration(seconds: 6));
    });
  });

  testWidgets('an area of an unknown type keeps its fingers and does nothing', (tester) async {
    final p = await show(tester, [area('swirl', {'events': ['A']})]);
    await tester.tapAt(p.at(50, 50));
    await tester.pump(ms * 100);
    await tester.tapAt(p.at(50, 50));
    await tester.pump(ms * 500);
    expect((p.take().length, p.bars), (0, 0));
    expect(tester.takeException(), isNull);
  });

  testWidgets('the same component twice, also with the same id: each has its own fingers and its own hold', (tester) async {
    final p = Panel(tester, [hold]);
    p.others = [
      LayoutGauge(id: 'c', type: 'component', x: 500, y: 300, w: 200, h: 100, options: {
        'def': {'width': 200, 'height': 100, 'parts': const [], 'areas': [hold]},
      }),
    ];
    await p.show();
    final a = await tester.startGesture(const Offset(550, 350), pointer: 1);
    final b = await tester.startGesture(p.at(50, 50), pointer: 2);
    expect(p.take(), ['hold c/0 [DOWN] [UP]', 'hold c#2/0 [DOWN] [UP]']);
    await a.up();
    expect(p.take(), ['release c/0']);
    await b.up();
    expect(p.take(), ['release c#2/0']);
    await tester.pump(ms * 200);
  });

  for (final touch in [false, true]) {
    testWidgets('a key under the display of a frame: ${touch ? 'the display takes the finger' : 'it can be pressed, as in the browser'}', (tester) async {
      final feed = DisplayFeed('pfd'), pressed = <String>[], touched = <String>[];
      addTearDown(feed.dispose);
      await tester.pumpWidget(MaterialApp(
        home: LayoutView(
          layout: GaugeLayout(id: 'l', name: 'l', width: 800, height: 600, gauges: [
            LayoutGauge(id: 'c', type: 'component', x: 0, y: 0, w: 400, h: 200, options: {
              'def': {'width': 400, 'height': 200, 'parts': const [], 'areas': [area('press', {'events': ['KEY']})]},
            }),
            LayoutGauge(id: 'c/display1', type: 'glass', x: 0, y: 0, w: 400, h: 200, options: {'display': 'pfd'}),
          ]),
          values: GaugeValues(),
          feedFor: (_) => feed,
          takesTouch: (_) => touch,
          onTouch: (id, kind, at) => touched.add(kind),
          onZoom: (id, steps, at) {},
          onPress: pressed.addAll,
          canPress: true,
        ),
      ));
      await tester.tapAt(const Offset(50, 50));
      expect(pressed, touch ? isEmpty : ['KEY']);
      expect(touched, isEmpty, reason: 'it has no picture yet to press on');
      await tester.pump(const Duration(seconds: 1));
    });
  }

  testWidgets('a component the host does not have: a note in its place, and no areas', (tester) async {
    final values = GaugeValues();
    final sent = <String>[];
    await tester.pumpWidget(MaterialApp(
      home: LayoutView(
        layout: GaugeLayout(id: 'l', name: 'l', width: 800, height: 600, gauges: [LayoutGauge(id: 'c', type: 'component', x: 0, y: 0, w: 400, h: 200, options: {'component': 'lost', 'def': null})]),
        values: values,
        onPress: sent.addAll,
      ),
    ));
    await tester.tapAt(const Offset(100, 100));
    expect(sent, isEmpty);
    expect(tester.takeException(), isNull);
    expect(find.byType(ComponentItem), findsOneWidget);
    expect(find.byType(KnobItem), findsNothing);
  });
}
