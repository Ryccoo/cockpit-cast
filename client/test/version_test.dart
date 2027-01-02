// Version order for updates (lib/updater.dart), including betas: the same cases as the host's updater.

import 'package:cockpitcast/updater.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a release without the app for PCs is not an update', () {
    const now = ['CockpitCast-Host-Setup.exe', 'CockpitCast-Client-Setup.exe', 'CockpitCast-Client-linux-x64.tar.gz', 'SHA256SUMS.txt'];
    const later = ['CockpitCast-Host-Setup.exe', 'CockpitCast-Client-flutterpi-arm64.tar.gz', 'SHA256SUMS.txt'];
    bool windows(List<String> files) => releaseHasApp(files, windows: true, linuxDesktop: false);
    bool linux(List<String> files) => releaseHasApp(files, windows: false, linuxDesktop: true);
    expect([windows(now), linux(now), windows(later), linux(later)], [true, true, false, false]);
    expect(releaseHasApp(later, windows: false, linuxDesktop: false), true, reason: 'a Raspberry Pi under flutter-pi keeps its app');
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
