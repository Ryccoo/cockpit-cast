// The message in Settings that the web browser replaces this app on a PC (lib/settings_screen.dart).

import 'package:cockpitcast/settings_screen.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('the way to the browser opens once the sim PC is found', (tester) async {
    Future<FilledButton> shown(String? address) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: BrowserInstead(address: address))));
      return tester.widget<FilledButton>(find.byType(FilledButton));
    }

    expect((await shown(null)).enabled, false);
    expect((await shown('http://192.168.1.54:8800/view')).enabled, true);
    expect(find.textContaining('comes without it'), findsOneWidget);
  });
}
