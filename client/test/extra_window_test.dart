// Extra windows (client/lib/desktop.dart): what a copy of the app writes must be read. Nobody did, and a copy whose
// pipe was full stood still for ever: one monitor froze.

import 'dart:io';

import 'package:cockpitcast/desktop.dart';
import 'package:flutter_test/flutter_test.dart';

/// Starts a program as an extra window that runs [script] in the folder [dir].
Future<Process> start(Directory dir, String script, void Function(String) said) {
  final file = File('${dir.path}/run.${Platform.isWindows ? 'cmd' : 'sh'}')..writeAsStringSync(script);
  return startWindow(Platform.isWindows ? 'cmd.exe' : 'sh', [if (Platform.isWindows) '/c', file.path], said);
}

void main() {
  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('cockpitcast-window'));
  tearDown(() => dir.deleteSync(recursive: true));

  test('a window that says a lot goes on, and its first messages are in the log', () async {
    final done = File('${dir.path}/done'), said = <String>[], x = 'x' * 200;
    // More than a pipe holds, on both outputs (Windows: about 1 kB, Linux: 64 kB).
    final p = await start(
      dir,
      Platform.isWindows
          ? '@echo off\r\nfor /L %%i in (1,1,1000) do (\r\necho out %%i $x\r\necho error %%i $x 1>&2\r\n)\r\necho done>"${done.path}"\r\n'
          : 'i=0\nwhile [ \$i -lt 1000 ]; do i=\$((i+1)); echo "out \$i $x"; echo "error \$i $x" >&2; done\necho done >"${done.path}"\n',
      said.add,
    );
    addTearDown(p.kill);
    for (var i = 0; i < 100 && !done.existsSync(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    expect(done.existsSync(), isTrue, reason: 'it stands still');
    expect(said.where((l) => l.startsWith('error 1 ') || l.startsWith('out 1 ')), hasLength(2));
    expect([said.length, said.where((l) => l == '(more; not in this log)').length], [102, 2], reason: 'the log is for the first ones: it must not get full');
  });
}
