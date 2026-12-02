// Layout buttons (ButtonItem in layout_view.dart): a touch sends the button's cockpit event at once, and
// the screen's own tap (which opens the overlay bar) does not fire as well.
import 'package:flutter/gestures.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/layout_view.dart';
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
            child: ButtonItem(options: const {'label': 'SOFT 1', 'event': 'AS1000_PFD_SOFTKEYS_1'}, onPress: pressed.add),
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
      home: SizedBox(width: 120, height: 60, child: ButtonItem(options: const {'label': 'X'}, onPress: pressed.add)),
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
      home: SizedBox(width: 200, height: 100, child: LayoutView(layout: layout, values: GaugeValues(), onPress: pressed.add, canPress: true)),
    ));
    final key = tester.getRect(find.byType(ButtonItem));
    await tester.tapAt(Offset(key.right - 10, key.center.dy)); // under the label
    await tester.pump(const Duration(milliseconds: 200));
    expect(pressed, ['COM_SWAP']);
  });

  testWidgets('holding a key does not count as holding the screen (which opens the overlay)', (tester) async {
    final pressed = <String>[];
    var held = 0;
    await tester.pumpWidget(MaterialApp(
      home: RawGestureDetector(
        behavior: HitTestBehavior.opaque,
        gestures: {
          LongPressGestureRecognizer: GestureRecognizerFactoryWithHandlers<LongPressGestureRecognizer>(
            () => LongPressGestureRecognizer(duration: const Duration(seconds: 2)),
            (r) => r.onLongPress = () => held++,
          ),
        },
        child: Center(child: SizedBox(width: 120, height: 60, child: ButtonItem(options: const {'label': 'K', 'event': 'KEY'}, onPress: pressed.add))),
      ),
    ));
    final g = await tester.startGesture(tester.getCenter(find.byType(ButtonItem)));
    await tester.pump(const Duration(seconds: 3));
    await g.up();
    await tester.pump(const Duration(milliseconds: 200));
    expect(pressed, ['KEY']);
    expect(held, 0);
    // Beside the key: the hold counts.
    final h = await tester.startGesture(const Offset(5, 5));
    await tester.pump(const Duration(seconds: 3));
    await h.up();
    expect(held, 1);
  });
}
