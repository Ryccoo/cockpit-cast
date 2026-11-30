// Layout buttons (ButtonItem in layout_view.dart): a touch sends the button's cockpit event at once, and
// the screen's own tap (which opens the overlay bar) does not fire as well.
import 'package:cockpitcast/layout_view.dart';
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
    expect(find.text('SOFT 1'), findsOneWidget);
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
}
