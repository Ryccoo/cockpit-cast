// Bezel knobs (KnobItem in bezel.dart): drag up turns right (one click per knobStep pixels), drag down
// turns left, a tap switches a dual knob's ring, a long press pushes.
import 'package:cockpitcast/bezel.dart';
import 'package:flutter/gestures.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/layout_view.dart';
import 'package:cockpitcast/protocol.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

const dual = {
  'outer': {'inc': 'OUT_INC', 'dec': 'OUT_DEC'},
  'inner': {'inc': 'IN_INC', 'dec': 'IN_DEC'},
  'push': 'PUSH',
};

Future<List<String>> knob(WidgetTester tester, Map<String, dynamic> options) async {
  final sent = <String>[];
  await tester.pumpWidget(MaterialApp(home: Center(child: SizedBox(width: 130, height: 130, child: KnobItem(options: options, onPress: sent.addAll)))));
  return sent;
}

void main() {
  testWidgets('dragging up turns the outer ring right, one click per step; down turns it left', (tester) async {
    final sent = await knob(tester, dual);
    await tester.drag(find.byType(KnobItem), Offset(0, -(knobStep * 3 + 2)));
    await tester.pump();
    expect(sent, ['OUT_INC', 'OUT_INC', 'OUT_INC']);
    sent.clear();
    await tester.drag(find.byType(KnobItem), Offset(0, knobStep * 2 + 2));
    await tester.pump();
    expect(sent, ['OUT_DEC', 'OUT_DEC']);
  });

  testWidgets('a tap switches to the inner ring, another tap back', (tester) async {
    final sent = await knob(tester, dual);
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    await tester.drag(find.byType(KnobItem), Offset(0, -(knobStep + 2)));
    expect(sent, ['IN_INC']);
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    await tester.drag(find.byType(KnobItem), Offset(0, knobStep + 2));
    expect(sent, ['IN_INC', 'OUT_DEC']);
  });

  testWidgets('a long press pushes, and does not switch the ring', (tester) async {
    final sent = await knob(tester, dual);
    final g = await tester.startGesture(tester.getCenter(find.byType(KnobItem)));
    await tester.pump(const Duration(milliseconds: 600));
    await g.up();
    await tester.pump(const Duration(milliseconds: 300));
    expect(sent, ['PUSH']);
    await tester.drag(find.byType(KnobItem), Offset(0, -(knobStep + 2)));
    expect(sent, ['PUSH', 'OUT_INC']);
  });

  testWidgets('a single knob: taps do nothing, drags turn it', (tester) async {
    final sent = await knob(tester, const {'outer': {'inc': 'R_INC', 'dec': 'R_DEC'}});
    await tester.tap(find.byType(KnobItem));
    await tester.pump(const Duration(milliseconds: 600));
    await tester.drag(find.byType(KnobItem), Offset(0, knobStep + 2));
    expect(sent, ['R_DEC']);
  });

  testWidgets('a right-click neither switches the ring nor pushes', (tester) async {
    final sent = await knob(tester, dual);
    final g = await tester.startGesture(tester.getCenter(find.byType(KnobItem)), kind: PointerDeviceKind.mouse, buttons: kSecondaryMouseButton);
    await tester.pump(const Duration(milliseconds: 800));
    await g.up();
    await tester.drag(find.byType(KnobItem), Offset(0, -(knobStep + 2)));
    expect(sent, ['OUT_INC']); // still the outer ring, and no push
  });

  testWidgets('a second finger does not turn the knob', (tester) async {
    final sent = await knob(tester, dual);
    final c = tester.getCenter(find.byType(KnobItem));
    final a = await tester.startGesture(c + const Offset(0, -40), pointer: 1);
    final b = await tester.startGesture(c + const Offset(0, 40), pointer: 2);
    await a.moveBy(const Offset(0, 1));
    await b.moveBy(const Offset(0, 1));
    await tester.pump();
    expect(sent, isEmpty);
    await a.up();
    await b.up();
  });

  // In a layout: a knob near the bottom, a key, and room above them.
  Future<(List<String>, KnobSelection)> area(WidgetTester tester, Map<String, dynamic> options, [KnobOptions knobs = const KnobOptions()]) async {
    final sent = <String>[];
    final sel = KnobSelection(knobs);
    addTearDown(sel.dispose);
    await tester.pumpWidget(MaterialApp(
      home: KnobDragArea(
        selection: sel,
        child: Stack(children: [
          Positioned(left: 300, top: 480, width: 100, height: 100, child: KnobItem(options: options, onPress: sent.addAll, selection: sel)),
          Positioned(left: 500, top: 500, width: 80, height: 50, child: ButtonItem(options: const {'label': 'ENT', 'event': 'ENT'}, onPress: sent.addAll)),
        ]),
      ),
    ));
    return (sent, sel);
  }

  testWidgets('a tap selects a knob; then a drag anywhere turns it, up or right turning right', (tester) async {
    final (sent, sel) = await area(tester, dual);
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep + 2))); // nothing selected: nothing
    expect(sent, isEmpty);
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    expect(sel.active, isTrue);
    expect(sent, isEmpty, reason: 'selecting only selects');
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep * 2 + 2)));
    await tester.dragFrom(const Offset(100, 300), Offset(knobStep + 2, 0));
    await tester.dragFrom(const Offset(100, 300), Offset(-(knobStep + 2), 0));
    expect(sent, ['OUT_INC', 'OUT_INC', 'OUT_INC', 'OUT_DEC']);
  });

  testWidgets('tapping the selected dual knob switches its ring; a key keeps the selection', (tester) async {
    final (sent, _) = await area(tester, dual);
    await tester.tap(find.byType(KnobItem));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byType(KnobItem));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byType(ButtonItem));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep + 2)));
    expect(sent, ['ENT', 'IN_INC']);
  });

  testWidgets('a drag that starts on a key does not turn the selected knob', (tester) async {
    final (sent, _) = await area(tester, dual);
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    await tester.drag(find.byType(ButtonItem), Offset(0, -(knobStep * 2 + 2)));
    await tester.pump(const Duration(milliseconds: 200));
    expect(sent, ['ENT']);
  });

  testWidgets('the selection ends 5 s after the last turn, or when a single knob is tapped again', (tester) async {
    var (sent, sel) = await area(tester, dual);
    await tester.tap(find.byType(KnobItem));
    await tester.pump(const Duration(seconds: 4));
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep + 2)));
    await tester.pump(const Duration(seconds: 4)); // 4 s after the turn: still selected
    expect(sel.active, isTrue);
    await tester.pump(const Duration(seconds: 2));
    expect(sel.active, isFalse);
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep + 2)));
    expect(sent, ['OUT_INC']);

    (sent, sel) = await area(tester, {'outer': {'inc': 'R_INC', 'dec': 'R_DEC'}});
    await tester.tap(find.byType(KnobItem));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    expect(sel.active, isFalse);
  });

  testWidgets('"until I tap somewhere else": no time limit; a tap on an empty part deselects', (tester) async {
    final (sent, sel) = await area(tester, dual, const KnobOptions(holdSeconds: 0));
    await tester.tap(find.byType(KnobItem));
    await tester.pump(const Duration(minutes: 2));
    expect(sel.active, isTrue);
    await tester.tap(find.byType(ButtonItem)); // a key keeps it
    await tester.pump(const Duration(milliseconds: 200));
    expect(sel.active, isTrue);
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep + 2)));
    expect(sel.active, isTrue);
    await tester.tapAt(const Offset(100, 300));
    await tester.pump();
    expect(sel.active, isFalse);
    expect(sent, ['ENT', 'OUT_INC']);
  });

  testWidgets('"drag anywhere" off: only a drag on the knob turns it', (tester) async {
    final (sent, sel) = await area(tester, dual, const KnobOptions(dragAnywhere: false));
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    expect(sel.active, isTrue);
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep * 2 + 2)));
    expect(sent, isEmpty);
    await tester.drag(find.byType(KnobItem), Offset(0, -(knobStep + 2)));
    expect(sent, ['OUT_INC']);
  });

  testWidgets('"tap again to deselect" off: a single knob stays selected when tapped again', (tester) async {
    final (_, sel) = await area(tester, {'outer': {'inc': 'R_INC', 'dec': 'R_DEC'}}, const KnobOptions(tapDeselects: false));
    await tester.tap(find.byType(KnobItem));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    expect(sel.active, isTrue);
    await tester.pump(const Duration(seconds: 6));
    expect(sel.active, isFalse);
  });

  testWidgets('a drag follows the direction it first moved in: a diagonal neither cancels out nor speeds up', (tester) async {
    final sent = await knob(tester, dual);
    await tester.drag(find.byType(KnobItem), Offset(knobStep * 2 + 2, knobStep * 0.8)); // mostly right, a bit down
    await tester.pump();
    expect(sent, ['OUT_INC', 'OUT_INC']);
    sent.clear();
    await tester.drag(find.byType(KnobItem), Offset(-(knobStep * 0.8), -(knobStep + 2))); // mostly up, a bit left
    await tester.pump();
    expect(sent, ['OUT_INC']);
  });

  testWidgets('a touch the system cancels is not a tap: it neither selects nor switches the ring', (tester) async {
    final (sent, sel) = await area(tester, dual);
    final g = await tester.startGesture(tester.getCenter(find.byType(KnobItem)));
    await g.cancel();
    await tester.pump();
    expect(sel.active, isFalse);
    await tester.tap(find.byType(KnobItem));
    await tester.pump();
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep + 2)));
    expect(sent, ['OUT_INC'], reason: 'still the outer ring');
  });

  group('a layout that changes while a knob is selected', () {
    LayoutGauge k(String id, double x, String ev) => LayoutGauge(id: id, type: 'knob', x: x, y: 0, w: 100, h: 100, options: {'outer': {'inc': '${ev}_INC', 'dec': '${ev}_DEC'}});
    GaugeLayout layout(List<LayoutGauge> g) => GaugeLayout(id: 'l', name: 'l', width: 800, height: 400, gauges: g);
    Future<void> show(WidgetTester tester, GaugeLayout l, List<String> sent) =>
        tester.pumpWidget(MaterialApp(home: SizedBox(width: 800, height: 400, child: LayoutView(layout: l, values: GaugeValues(), onPress: sent.addAll, canPress: true))));

    testWidgets('an item added before it: nothing stays selected, no other knob turns', (tester) async {
      final sent = <String>[];
      await show(tester, layout([k('hdg', 0, 'HDG'), k('alt', 200, 'ALT')]), sent);
      await tester.tap(find.byType(KnobItem).at(1)); // ALT
      await tester.pump();
      await show(tester, layout([k('crs', 400, 'CRS'), k('hdg', 0, 'HDG'), k('alt', 200, 'ALT')]), sent);
      await tester.dragFrom(const Offset(700, 300), Offset(0, -(knobStep + 2)));
      expect(sent, isEmpty);
    });

    testWidgets('the same layout sent again (another layout was saved): the knob stays selected', (tester) async {
      final sent = <String>[];
      await show(tester, layout([k('hdg', 0, 'HDG'), k('alt', 200, 'ALT')]), sent);
      await tester.tap(find.byType(KnobItem).at(1));
      await tester.pump();
      await show(tester, layout([k('hdg', 0, 'HDG'), k('alt', 200, 'ALT')]), sent); // equal, not the same object
      await tester.dragFrom(const Offset(700, 300), Offset(0, -(knobStep + 2)));
      expect(sent, ['ALT_INC']);
    });

    testWidgets('the selected knob removed: no error, nothing turns', (tester) async {
      final sent = <String>[];
      await show(tester, layout([k('hdg', 0, 'HDG'), k('alt', 200, 'ALT')]), sent);
      await tester.tap(find.byType(KnobItem).at(1));
      await tester.pump();
      await show(tester, layout([k('hdg', 0, 'HDG')]), sent);
      expect(tester.takeException(), isNull);
      await tester.dragFrom(const Offset(700, 300), Offset(0, -(knobStep + 2)));
      expect(sent, isEmpty);
    });
  });

  testWidgets('while a finger turns a knob, a second finger elsewhere turns nothing', (tester) async {
    final (sent, _) = await area(tester, dual);
    final onKnob = await tester.startGesture(tester.getCenter(find.byType(KnobItem)), pointer: 1);
    await onKnob.moveBy(Offset(0, -(knobStep + 2))); // selects it and turns it once
    await tester.pump();
    final elsewhere = await tester.startGesture(const Offset(100, 300), pointer: 2);
    await elsewhere.moveBy(Offset(0, -(knobStep * 3 + 2)));
    await tester.pump();
    expect(sent, ['OUT_INC']);
    await elsewhere.up();
    await onKnob.up();
    // Both lifted: a drag anywhere turns the selected knob again.
    await tester.dragFrom(const Offset(100, 300), Offset(0, -(knobStep + 2)));
    expect(sent, ['OUT_INC', 'OUT_INC']);
  });

  testWidgets('the layout redrawn with equal knob settings does not keep the knob selected longer', (tester) async {
    final sent = <String>[];
    final l = GaugeLayout(id: 'l', name: 'l', width: 800, height: 400, gauges: [
      LayoutGauge(id: 'k', type: 'knob', x: 0, y: 0, w: 100, h: 100, options: {'outer': {'inc': 'K_INC', 'dec': 'K_DEC'}}),
    ]);
    var hold = 5; // not a constant: a new KnobOptions each time, like Settings.knobs
    Future<void> show() => tester.pumpWidget(MaterialApp(
        home: SizedBox(width: 800, height: 400, child: LayoutView(layout: l, values: GaugeValues(), onPress: sent.addAll, canPress: true, knobs: KnobOptions(holdSeconds: hold)))));
    await show();
    await tester.tap(find.byType(KnobItem));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(seconds: 1));
      await show(); // the screen redraws every second (status updates)
    }
    await tester.dragFrom(const Offset(700, 300), Offset(0, -(knobStep + 2)));
    expect(sent, isEmpty, reason: 'deselected 5 s after the tap');
  });
}
