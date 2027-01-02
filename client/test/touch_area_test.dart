// TouchArea: a finger on a display that takes touches goes to the host as a place within the display.
import 'package:flutter/gestures.dart';
import 'package:cockpitcast/bezel.dart';
import 'package:cockpitcast/host_connection.dart';
import 'package:cockpitcast/overlay_gesture.dart';
import 'package:cockpitcast/touch_area.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  late List<String> sent;
  late int bars;

  Future<Offset> show(WidgetTester tester, {bool canPress = true, bool Function()? turnsKnob, Rect? crop, BoxFit fit = BoxFit.contain}) async {
    sent = [];
    bars = 0;
    final feed = DisplayFeed('gtc')
      ..width = 200
      ..height = 100;
    await tester.pumpWidget(MaterialApp(
      home: OverlayGesture(
        onToggle: () => bars++,
        child: Center(
          child: SizedBox(
            width: 200,
            height: 200, // the picture is 200x100 in the middle, black bars above and below
            child: TouchArea(
              feed: feed,
              canPress: canPress,
              turnsKnob: turnsKnob,
              crop: crop,
              fit: fit,
              onTouch: (d, k, at) => sent.add('$d $k ${at.dx.toStringAsFixed(2)},${at.dy.toStringAsFixed(2)}'),
              onZoom: (d, steps, at) => sent.add('$d zoom $steps ${at.dx.toStringAsFixed(2)},${at.dy.toStringAsFixed(2)}'),
              child: const SizedBox.expand(),
            ),
          ),
        ),
      ),
    ));
    return tester.getTopLeft(find.byType(TouchArea));
  }

  testWidgets('down, move and up, as fractions of the picture; the black bars take nothing', (tester) async {
    final o = await show(tester);
    await tester.tapAt(o + const Offset(100, 20));
    expect(sent, isEmpty);
    final g = await tester.startGesture(o + const Offset(50, 75));
    await g.moveTo(o + const Offset(100, 100), timeStamp: const Duration(milliseconds: 50));
    await g.moveTo(o + const Offset(150, 300), timeStamp: const Duration(milliseconds: 60)); // too soon, and outside
    await g.up();
    expect(sent, ['gtc down 0.25,0.25', 'gtc move 0.50,0.50', 'gtc up 0.75,1.00']);
  });

  testWidgets('the mouse wheel: a step for each notch, at its place; nothing on the black bars', (tester) async {
    final o = await show(tester);
    final mouse = TestPointer(1, PointerDeviceKind.mouse);
    for (final (x, y, dy) in [(50.0, 75.0, -100.0), (50.0, 75.0, 100.0), (100.0, 20.0, 100.0), (50.0, 75.0, 0.0)]) {
      mouse.hover(o + Offset(x, y));
      await tester.sendEventToBinding(mouse.scroll(Offset(0, dy)));
    }
    expect(sent, ['gtc zoom 1 0.25,0.25', 'gtc zoom -1 0.25,0.25']);
  });

  testWidgets('a cropped part gives places within the whole display', (tester) async {
    final o = await show(tester, crop: const Rect.fromLTWH(0.5, 0, 0.5, 1)); // 100x100, fills the square
    await tester.tapAt(o + const Offset(100, 100));
    expect(sent, ['gtc down 0.75,0.50', 'gtc up 0.75,0.50']);
  });

  testWidgets('a double tap goes to the cockpit; without permission it opens the bar', (tester) async {
    for (final allowed in [true, false]) {
      final o = await show(tester, canPress: allowed);
      await tester.tapAt(o + const Offset(100, 100));
      await tester.pump(const Duration(milliseconds: 100));
      await tester.tapAt(o + const Offset(100, 100));
      expect(sent.length, 4);
      expect(bars, allowed ? 0 : 1);
    }
  });

  testWidgets('while a drag turns a knob: only a tap goes to the cockpit, once it comes up', (tester) async {
    final o = await show(tester, turnsKnob: () => true);
    final g = await tester.startGesture(o + const Offset(100, 100), pointer: 5);
    expect(sent, isEmpty);
    await g.up();
    expect(sent, ['gtc down 0.50,0.50', 'gtc up 0.50,0.50']);
    final d = await tester.startGesture(o + const Offset(100, 100), pointer: 6);
    ControlTouches.takeLater(6); // what KnobDragArea does once the finger moved
    await d.up();
    expect(sent.length, 2);
  });

  testWidgets('a tap with two fingers opens the bar and clicks nothing', (tester) async {
    final o = await show(tester);
    final a = await tester.startGesture(o + const Offset(60, 100), pointer: 7);
    final b = await tester.startGesture(o + const Offset(140, 100), pointer: 8);
    expect(bars, 0); // not before they are up: it may be a pinch
    await a.up();
    await b.up();
    expect(sent.map((s) => s.split(' ')[1]), ['down', 'cancel']);
    expect(bars, 1);
  });

  testWidgets('the second of two fingers presses nothing, wherever the first one is', (tester) async {
    final o = await show(tester); // black bars above and below
    final a = await tester.startGesture(o + const Offset(100, 10), pointer: 7);
    final b = await tester.startGesture(o + const Offset(100, 100), pointer: 8);
    await a.up();
    await b.up();
    expect(sent, isEmpty);
    expect(bars, 1);
  });

  testWidgets('a pinch zooms the display between the fingers, opens no bar and clicks nothing', (tester) async {
    final o = await show(tester);
    final a = await tester.startGesture(o + const Offset(50, 100), pointer: 7);
    final b = await tester.startGesture(o + const Offset(150, 100), pointer: 8);
    await b.moveTo(o + const Offset(200, 100)); // 100 -> 150 apart
    await a.moveTo(o + const Offset(110, 100)); // -> 90
    await a.up();
    await b.up();
    expect(sent, ['gtc down 0.25,0.50', 'gtc cancel 0.25,0.50', 'gtc zoom 1 0.50,0.50', 'gtc zoom -1 0.50,0.50']);
    expect(bars, 0);
  });

  testWidgets('a pinch ends when its display changes or leaves the screen', (tester) async {
    final o = await show(tester);
    await tester.startGesture(o + const Offset(50, 100), pointer: 7);
    final b = await tester.startGesture(o + const Offset(150, 100), pointer: 8);
    await tester.pumpWidget(const SizedBox());
    await b.moveTo(o + const Offset(250, 100));
    expect(sent.where((s) => s.contains('zoom')), isEmpty);
  });

  testWidgets('a second finger counts beside the picture too, and a third presses nothing', (tester) async {
    for (final places in const [
      [Offset(100, 10), Offset(100, 100)], // the first on the black bar
      [Offset(40, 100), Offset(100, 100), Offset(160, 100)],
    ]) {
      final o = await show(tester);
      final fingers = [for (final (i, p) in places.indexed) await tester.startGesture(o + p, pointer: 10 + i)];
      for (final f in fingers) {
        await f.up();
      }
      expect(sent.where((s) => s.contains(' up ')), isEmpty);
      expect(bars, places.length == 2 ? 1 : 0);
      await tester.tapAt(o + const Offset(100, 100), pointer: 20); // all are up: the next tap counts again
      expect(sent.last, startsWith('gtc up'));
      await tester.pump(const Duration(seconds: 1));
    }
  });

  testWidgets('a swipe while another finger turns the knob is no tap', (tester) async {
    final o = await show(tester, turnsKnob: () => true);
    final g = await tester.startGesture(o + const Offset(40, 100), pointer: 5);
    await g.moveTo(o + const Offset(140, 100));
    await g.up();
    expect(sent, isEmpty);
  });

  testWidgets('two fingers turn the selected knob no further', (tester) async {
    final turns = <int>[], sel = KnobSelection();
    addTearDown(sel.dispose);
    var bar = 0;
    await tester.pumpWidget(MaterialApp(
      home: OverlayGesture(
        onToggle: () => bar++,
        child: KnobDragArea(
          selection: sel,
          child: TouchArea(
            feed: DisplayFeed('gtc')
              ..width = 200
              ..height = 100,
            canPress: true,
            turnsKnob: () => sel.active,
            onTouch: (d, k, at) => fail('$d $k'),
            onZoom: (d, steps, at) => fail('$d zoom $steps'),
            child: const SizedBox.expand(),
          ),
        ),
      ),
    ));
    sel.select(Object(), turns.add);
    final a = await tester.startGesture(const Offset(300, 300), pointer: 30);
    final b = await tester.startGesture(const Offset(400, 300), pointer: 31);
    await a.moveBy(const Offset(0, 60));
    await b.moveBy(const Offset(0, 60));
    await a.up();
    final again = await tester.startGesture(const Offset(300, 300), pointer: 33); // in place of the first
    await again.moveBy(const Offset(0, 60));
    await again.up();
    await b.up();
    expect(bar, 0); // they moved
    expect(turns, isEmpty);
    final c = await tester.startGesture(const Offset(300, 300), pointer: 32); // the next drag turns it again
    await c.moveBy(const Offset(0, 60));
    await c.up();
    expect(turns, isNotEmpty);
    sel.clear();
  });

  testWidgets('a display that leaves the screen under a waiting finger gets no tap', (tester) async {
    final o = await show(tester, turnsKnob: () => true);
    final g = await tester.startGesture(o + const Offset(100, 100));
    await tester.pumpWidget(const SizedBox());
    await g.up();
    expect(sent, isEmpty);
  });

  testWidgets('displays side by side and on top of each other: one press ends, the top one zooms', (tester) async {
    Widget area(String name, double left, double width) => Positioned(
          left: left, top: 0, width: width, height: 200,
          child: TouchArea(feed: (DisplayFeed(name)..width = 200..height = 200), canPress: true, fit: BoxFit.fill, onTouch: (d, k, at) => sent.add('$name $k'), onZoom: (d, steps, at) => sent.add('$name zoom $steps'), child: const SizedBox.expand()),
        );
    await tester.pumpWidget(MaterialApp(home: OverlayGesture(onToggle: () => bars++, child: Stack(children: [area('under', 0, 400), area('top', 100, 200)]))));
    final a = await tester.startGesture(const Offset(150, 100), pointer: 7); // top
    final b = await tester.startGesture(const Offset(250, 100), pointer: 8);
    await b.moveTo(const Offset(290, 100));
    await a.up();
    await b.up();
    expect(sent, ['top down', 'top cancel', 'top zoom 1']);
    sent.clear();
    final c = await tester.startGesture(const Offset(50, 100), pointer: 9); // under
    final d = await tester.startGesture(const Offset(250, 100), pointer: 10); // top
    await c.up();
    await d.up();
    expect(sent, ['under down', 'under cancel']);
  });

  testWidgets('a layout that shows a display twice: one finger on it at a time', (tester) async {
    sent = [];
    final feed = DisplayFeed('gtc')
      ..width = 100
      ..height = 100;
    Widget part(String name) => Expanded(child: TouchArea(feed: feed, canPress: true, onTouch: (d, k, at) => sent.add('$name $k'), onZoom: (d, steps, at) {}, child: const SizedBox.expand()));
    await tester.pumpWidget(MaterialApp(home: OverlayGesture(onToggle: () {}, child: Row(children: [part('left'), part('right')]))));
    final a = await tester.startGesture(const Offset(200, 300), pointer: 40);
    final b = await tester.createGesture(pointer: 41);
    await b.down(const Offset(600, 300), timeStamp: const Duration(seconds: 1)); // later: not two together
    await b.up();
    await a.up();
    await tester.tapAt(const Offset(600, 300), pointer: 42);
    expect(sent, ['left down', 'left up', 'right down', 'right up']);
  });

  testWidgets('the right mouse button and a finger taken away', (tester) async {
    final o = await show(tester);
    await tester.tapAt(o + const Offset(100, 100), buttons: kSecondaryMouseButton, kind: PointerDeviceKind.mouse);
    expect(sent, isEmpty);
    expect(bars, 1);
    await tester.startGesture(o + const Offset(100, 100));
    await tester.pumpWidget(const SizedBox());
    expect(sent.last, startsWith('gtc cancel'));
  });
}
