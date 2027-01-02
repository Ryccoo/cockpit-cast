// On a PC the web browser replaces this app: the message in Settings (lib/settings_screen.dart), its address, and the
// switch that people turn off when they change (saved at once, lib/settings.dart).

import 'package:cockpitcast/desktop.dart';
import 'package:cockpitcast/host_connection.dart';
import 'package:cockpitcast/settings.dart';
import 'package:cockpitcast/settings_screen.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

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

  test('the address: of the sim PC that is connected now', () {
    final c = HostConnection(host: 'sim-pc', port: 8810, clientName: 'test');
    String? at(LinkState state) => viewAddress(c..state = state);
    expect(viewAddress(null), null);
    expect([for (final s in LinkState.values) if (at(s) != null) s], [LinkState.connected]);
    expect(at(LinkState.connected), 'http://sim-pc:8810/view');
  });

  test('closing the app waits for a switch that is being changed', () async {
    var done = false;
    unfinished = Future.delayed(const Duration(milliseconds: 50), () => done = true);
    await beforeExit();
    expect(done, true);

    unfinished = Future.delayed(const Duration(milliseconds: 1), () => throw StateError('not saved'));
    await beforeExit(); // closes all the same
  });

  test('one switch is saved without the rest, for its own profile', () async {
    SharedPreferences.setMockInitialValues({'launchAtLogin': true, 'left.launchAtLogin': true, 'left.autoStart': true});
    await Settings(profile: 'left', clientName: 'test').saveSwitch('launchAtLogin', false);
    final p = await SharedPreferences.getInstance();
    expect([p.getBool('launchAtLogin'), p.getBool('left.launchAtLogin'), p.getBool('left.autoStart')], [true, false, true]);
  });
}
