// Bezel knobs (KnobItem in bezel.dart): drag up turns right (one click per knobStep pixels), drag down
// turns left, a tap switches a dual knob's ring, a long press pushes.
import 'package:cockpitcast/bezel.dart';
import 'package:flutter/gestures.dart';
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
}
