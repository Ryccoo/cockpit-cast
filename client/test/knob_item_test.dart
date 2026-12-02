// Bezel knobs (KnobItem in bezel.dart): drag up turns right (one click per knobStep pixels), drag down
// turns left, a tap switches a dual knob's ring, a long press pushes.
import 'package:cockpitcast/bezel.dart';
import 'package:flutter/gestures.dart';
import 'package:cockpitcast/layout_view.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

const dual = {
  'outer': {'inc': 'OUT_INC', 'dec': 'OUT_DEC'},
  'inner': {'inc': 'IN_INC', 'dec': 'IN_DEC'},
  'push': 'PUSH',
};

Future<List<String>> knob(WidgetTester tester, Map<String, dynamic> options) async {
  final sent = <String>[];
  await tester.pumpWidget(MaterialApp(home: Center(child: SizedBox(width: 130, height: 130, child: KnobItem(options: options, onPress: sent.add)))));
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
          Positioned(left: 300, top: 480, width: 100, height: 100, child: KnobItem(options: options, onPress: sent.add, selection: sel)),
          Positioned(left: 500, top: 500, width: 80, height: 50, child: ButtonItem(options: const {'label': 'ENT', 'event': 'ENT'}, onPress: sent.add)),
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
}
