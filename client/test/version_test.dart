// Version order for updates (lib/updater.dart), including betas: the same cases as the host's updater.

import 'package:cockpitcast/updater.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a release without the app for PCs is not an update', () {
    const now = ['CockpitCast-Host-Setup.exe', 'CockpitCast-Client-Setup.exe', 'CockpitCast-Client-linux-x64.tar.gz', 'SHA256SUMS.txt'];
    const later = ['CockpitCast-Host-Setup.exe', 'CockpitCast-Client-flutterpi-arm64.tar.gz', 'SHA256SUMS.txt'];
    const linuxBuildFailed = ['CockpitCast-Host-Setup.exe', 'CockpitCast-Client-Setup.exe', 'SHA256SUMS.txt'];
    expect([for (final files in [now, later, linuxBuildFailed]) releaseHasApp(files, desktop: true)], [true, false, true]);
    expect(releaseHasApp(later, desktop: false), true, reason: 'a Raspberry Pi under flutter-pi keeps its app');

    final u = Updater.instance..latest = '99.0.0';
    Map<String, String> links(List<String> files) => {for (final f in files) f: 'https://example.com/$f'};
    u.assets = links(now);
    expect([u.newer, u.available], [true, true]);
    u.assets = links(later); // (tests run on a PC)
    expect([u.newer, u.available], [true, false], reason: 'else the app tries to install it at every start');
  });

  test('newerVersion orders releases and betas', () {
    const cases = [
      ('0.2.5', '0.2.4', true),
      ('0.2.10', '0.2.9', true),
      ('0.2.4', '0.2.4', false),
      ('0.2.5-beta.1', '0.2.4', true),
      ('0.2.5', '0.2.5-beta.1', true), // a release is newer than its betas
      ('0.2.5-beta.1', '0.2.5', false),
      ('0.2.5-beta.2', '0.2.5-beta.1', true),
      ('0.2.5-beta.10', '0.2.5-beta.2', true), // numbers as numbers
      ('0.2.5-beta.1', '0.2.5-beta.1', false),
      ('0.2.5-rc.1', '0.2.5-beta.3', true),
      ('0.3.0-beta.1', '0.2.9', true),
    ];
    for (final (a, b, want) in cases) {
      expect(newerVersion(a, b), want, reason: '$a > $b');
    }
  });
}
