// Layout buttons (ButtonItem in layout_view.dart): a touch sends the button's cockpit event at once, and
// the screen's own tap and double tap (which opens the overlay bar) do not fire as well.
import 'package:flutter/gestures.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/layout_view.dart';
import 'package:cockpitcast/overlay_gesture.dart';
import 'package:cockpitcast/protocol.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('a press sends the event once and does not reach the screen behind', (tester) async {
    final pressed = <String>[];
    var screenTaps = 0;
    await tester.pumpWidget(MaterialApp(
      home: GestureDetector(
        onTap: () => screenTaps++,
        child: Center(
          child: SizedBox(
            width: 120,
            height: 60,
            child: ButtonItem(options: const {'label': 'SOFT 1', 'event': 'AS1000_PFD_SOFTKEYS_1'}, onPress: pressed.addAll),
          ),
        ),
      ),
    ));
    await tester.tap(find.byType(ButtonItem));
    await tester.pump(const Duration(milliseconds: 200)); // the lit-up state ends
    expect(pressed, ['AS1000_PFD_SOFTKEYS_1']);
    expect(screenTaps, 0);
  });

  testWidgets('a button without an event sends nothing', (tester) async {
    final pressed = <String>[];
    await tester.pumpWidget(MaterialApp(
      home: SizedBox(width: 120, height: 60, child: ButtonItem(options: const {'label': 'X'}, onPress: pressed.addAll)),
    ));
    await tester.tap(find.byType(ButtonItem));
    await tester.pump(const Duration(milliseconds: 200));
    expect(pressed, isEmpty);
  });

  testWidgets('a label drawn over part of a key does not take its touches', (tester) async {
    final pressed = <String>[];
    // Like the bezels' COM swap key and the PUSH/SQ text next to it: the label covers the key's right part.
    final layout = GaugeLayout(id: 'l', name: 'l', width: 200, height: 100, gauges: [
      LayoutGauge(id: 'k', type: 'button', x: 0, y: 0, w: 120, h: 100, options: {'label': 'COM swap', 'event': 'COM_SWAP'}),
      LayoutGauge(id: 't', type: 'label', x: 80, y: 0, w: 120, h: 100, options: {'text': 'PUSH SQ'}),
    ]);
    await tester.pumpWidget(MaterialApp(
      home: SizedBox(width: 200, height: 100, child: LayoutView(layout: layout, values: GaugeValues(), onPress: pressed.addAll, canPress: true)),
    ));
    final key = tester.getRect(find.byType(ButtonItem));
    await tester.tapAt(Offset(key.right - 10, key.center.dy)); // under the label
    await tester.pump(const Duration(milliseconds: 200));
    expect(pressed, ['COM_SWAP']);
  });

  testWidgets('a double tap opens the overlay beside the keys, not on them, and a single tap never does', (tester) async {
    final pressed = <String>[];
    var toggles = 0;
    await tester.pumpWidget(MaterialApp(
      home: OverlayGesture(
        onToggle: () => toggles++,
        child: Center(child: SizedBox(width: 120, height: 60, child: ButtonItem(options: const {'label': 'K', 'event': 'KEY'}, onPress: pressed.addAll))),
      ),
    ));
    final key = tester.getCenter(find.byType(ButtonItem));
    // The key twice fast: two presses, no overlay.
    await tester.tapAt(key);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tapAt(key);
    await tester.pump(const Duration(milliseconds: 500));
    expect(pressed, ['KEY', 'KEY']);
    expect(toggles, 0);
    // Beside the key: one tap does nothing, two open it.
    await tester.tapAt(const Offset(5, 5));
    await tester.pump(const Duration(milliseconds: 600));
    expect(toggles, 0);
    await tester.tapAt(const Offset(5, 5));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tapAt(const Offset(8, 6));
    await tester.pump(const Duration(milliseconds: 500));
    expect(toggles, 1);
    // A key then the background fast: not a double tap.
    await tester.tapAt(key);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tapAt(const Offset(5, 5));
    await tester.pump(const Duration(milliseconds: 500));
    expect(toggles, 1);
  });

  testWidgets('a tap with two fingers opens the overlay beside the keys; one on a key only presses it', (tester) async {
    final pressed = <String>[];
    var toggles = 0;
    await tester.pumpWidget(MaterialApp(
      home: OverlayGesture(
        onToggle: () => toggles++,
        child: Center(child: SizedBox(width: 120, height: 60, child: ButtonItem(options: const {'label': 'K', 'event': 'KEY'}, onPress: pressed.addAll))),
      ),
    ));
    Future<void> both(Offset one, Offset other) async {
      final a = await tester.startGesture(one, pointer: 50), b = await tester.startGesture(other, pointer: 51);
      await a.up();
      await b.up();
      await tester.pump(const Duration(seconds: 1));
    }

    await both(const Offset(5, 5), const Offset(200, 5));
    expect((toggles, pressed.length), (1, 0));
    final key = tester.getCenter(find.byType(ButtonItem));
    await both(key, const Offset(5, 5));
    await both(const Offset(5, 5), key);
    expect((toggles, pressed.length), (1, 2));
  });

  testWidgets('a right-click on a key opens the overlay and does not press the key', (tester) async {
    final pressed = <String>[];
    var toggles = 0;
    await tester.pumpWidget(MaterialApp(
      home: OverlayGesture(
        onToggle: () => toggles++,
        child: Center(child: SizedBox(width: 120, height: 60, child: ButtonItem(options: const {'label': 'AP', 'event': 'K:AP_MASTER'}, onPress: pressed.addAll))),
      ),
    ));
    final g = await tester.startGesture(tester.getCenter(find.byType(ButtonItem)), kind: PointerDeviceKind.mouse, buttons: kSecondaryMouseButton);
    await g.up();
    await tester.pump(const Duration(milliseconds: 200));
    expect(pressed, isEmpty);
    expect(toggles, 1);
  });
}
