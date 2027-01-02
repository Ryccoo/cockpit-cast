// Desktop-only features (Windows, Linux, macOS): monitors, window placement and full screen, the extra
// windows (one more copy of the app per extra output) and starting at sign-in.
// On phones and tablets these do nothing.

import 'dart:convert';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:screen_retriever/screen_retriever.dart';
import 'package:window_manager/window_manager.dart';

import 'log.dart';
import 'settings.dart';

bool get isDesktop => Platform.isWindows || Platform.isMacOS || (Platform.isLinux && !isEmbeddedLinux);

/// Running under flutter-pi (full screen on a board such as a Raspberry Pi, no desktop session): there
/// are no windows to manage, so the desktop features are off. Told by the program that runs the app,
/// not by a missing DISPLAY, which a service file or an SSH session may well set.
bool get isEmbeddedLinux => Platform.isLinux && isFlutterPiExecutable(Platform.resolvedExecutable);

/// Whether [executable] (the path of the running program) is flutter-pi.
bool isFlutterPiExecutable(String executable) => executable.split('/').last == 'flutter-pi';

/// A monitor as shown in Settings.
class MonitorInfo {
  MonitorInfo(this.index, this.display, this.primary);
  final int index;
  final Display display;
  final bool primary;

  String get id => display.id;
  String get label {
    final w = display.size.width.round(), h = display.size.height.round();
    final name = (display.name ?? '').trim();
    return 'Monitor ${index + 1}${name.isNotEmpty ? ' · $name' : ''} · $w × $h${primary ? ' · main' : ''}';
  }
}

Future<void> initDesktopWindow() async {
  if (!isDesktop) return;
  await windowManager.ensureInitialized();
  windowManager.addListener(_WindowLog());
}

/// Window events in the log (not every step of a move or resize: the app's metrics log covers those).
class _WindowLog with WindowListener {
  @override
  void onWindowEvent(String eventName) {
    if (eventName == 'move' || eventName == 'resize') return;
    AppLog.info('window', eventName);
  }
}

Future<List<MonitorInfo>> listMonitors() async {
  if (!isDesktop) return const [];
  try {
    final all = await screenRetriever.getAllDisplays();
    final primary = await screenRetriever.getPrimaryDisplay();
    return [for (var i = 0; i < all.length; i++) MonitorInfo(i, all[i], all[i].id == primary.id)];
  } catch (_) {
    return const [];
  }
}

/// The monitor an output is pinned to: by id, else by name, else by position in the list, else the first.
MonitorInfo? findMonitor(List<MonitorInfo> monitors, OutputConfig o) {
  if (monitors.isEmpty) return null;
  for (final m in monitors) {
    if (o.monitorId != null && m.id == o.monitorId) return m;
  }
  for (final m in monitors) {
    if (o.monitorName != null && o.monitorName!.isNotEmpty && m.display.name == o.monitorName) return m;
  }
  if (o.monitorIndex >= 0 && o.monitorIndex < monitors.length) return monitors[o.monitorIndex];
  return monitors.first;
}

/// Put this window on its monitor and make it full-screen (or a normal window there).
Future<void> placeWindow(OutputConfig o, {String? title}) async {
  if (!isDesktop) return;
  try {
    if (title != null) await windowManager.setTitle(title);
    final monitors = await listMonitors();
    final m = findMonitor(monitors, o);
    AppLog.info('window', 'placing on ${m?.label ?? 'the current monitor'}${o.fullscreen ? ', full screen' : ''} (${monitors.length} monitors)');
    if (await windowManager.isFullScreen()) await windowManager.setFullScreen(false);
    if (m != null) {
      final pos = m.display.visiblePosition ?? Offset.zero;
      final area = m.display.visibleSize ?? m.display.size;
      final w = (area.width * 0.7).clamp(480.0, area.width), h = (area.height * 0.7).clamp(320.0, area.height);
      await windowManager.setBounds(Rect.fromLTWH(pos.dx + (area.width - w) / 2, pos.dy + (area.height - h) / 2, w, h));
    }
    if (o.fullscreen) await windowManager.setFullScreen(true);
    await windowManager.show();
    await windowManager.focus();
  } catch (e) {
    // Placement is a nicety: if the platform refuses, the window simply stays where it is.
    AppLog.warn('window', 'placing the window failed: $e');
  }
}

/// Leave full screen and come back as a normal window (for the Settings page).
Future<void> restoreWindow() async {
  if (!isDesktop) return;
  try {
    if (await windowManager.isFullScreen()) await windowManager.setFullScreen(false);
    await windowManager.setTitle('CockpitCast');
  } catch (_) {}
}

// ---------------- extra windows ----------------

final List<Process> _children = [];

/// Start one more copy of the app for every output after the first.
Future<void> startExtraWindows(Settings s) async {
  await stopExtraWindows();
  if (!isDesktop || s.isChild || s.outputs.length < 2) return;
  for (var i = 1; i < s.outputs.length; i++) {
    final args = ['--child', '--output', '$i', if (s.profile.isNotEmpty) ...['--profile', s.profile]];
    try {
      _children.add(await startWindow(Platform.resolvedExecutable, args, (line) => AppLog.info('window', 'window ${i + 1} says: $line')));
      AppLog.info('window', 'started window ${i + 1} (pid ${_children.last.pid})');
    } catch (e) {
      AppLog.error('window', 'could not start window ${i + 1}: $e');
    }
  }
}

/// Starts [exe] as an extra window. What it writes (messages of the Flutter engine) must be read for as long as it runs:
/// a pipe holds only about 1 kB, and a window that cannot write any more stands still for ever. [said] gets the first
/// lines of both outputs, for the log.
Future<Process> startWindow(String exe, List<String> args, void Function(String line) said) async {
  const most = 50; // (an error with every picture must not fill the log)
  final p = await Process.start(exe, args, mode: ProcessStartMode.detachedWithStdio);
  for (final out in [p.stdout, p.stderr]) {
    var lines = 0;
    out.transform(const Utf8Decoder(allowMalformed: true)).transform(const LineSplitter()).listen((line) {
      if (line.isEmpty || lines > most) return;
      said(++lines > most ? '(more; not in this log)' : line);
    }, onError: (_) {}); // (the pipe is closed then: the window does not wait for it)
  }
  return p;
}

Future<void> stopExtraWindows() async {
  if (_children.isNotEmpty) AppLog.info('window', 'stopping ${_children.length} extra window(s)');
  for (final p in _children) {
    p.kill();
  }
  _children.clear();
}

/// Closing a window (its close button, Alt+F4, an installer or update closing the app): window 1 also
/// stops the extra windows. Every window then ends its process straight away.
///
/// Not windowManager.destroy(): letting the Flutter engine tear the window down crashes it on Windows
/// (Flutter 3.50: an access violation in flutter::FlutterWindowsView::GetEngine while a window message
/// is handled, 0xC0000005 then 0xC000041D), every time. Nothing is left to save then but [unfinished]: settings
/// are saved when the user saves them, and the log is written line by line.
class ExtraWindowsCloser with WindowListener {
  static final ExtraWindowsCloser instance = ExtraWindowsCloser._();
  ExtraWindowsCloser._();

  Future<void> install() async {
    if (!isDesktop) return;
    windowManager.addListener(this);
    await windowManager.setPreventClose(true);
  }

  @override
  void onWindowClose() async {
    AppLog.info('app', 'closing');
    await beforeExit();
    exit(0);
  }
}

/// A switch that takes effect at once and is still being changed when people close the app.
Future<void> unfinished = Future.value();

Future<void> beforeExit() async {
  await stopExtraWindows();
  try {
    await unfinished.timeout(const Duration(seconds: 3));
  } catch (_) {} // (late or failed: the app closes all the same)
}

// ---------------- start at sign-in ----------------

const _runKey = r'HKCU\Software\Microsoft\Windows\CurrentVersion\Run';

String _valueName(String profile) => profile.isEmpty ? 'CockpitCast' : 'CockpitCast-$profile';

/// Register (or remove) the app to start when the user signs in.
Future<String?> setLaunchAtLogin(bool on, {String profile = ''}) async {
  if (!isDesktop) return null;
  final exe = Platform.resolvedExecutable;
  final extra = profile.isEmpty ? '' : ' --profile $profile';
  try {
    if (Platform.isWindows) {
      final r = on
          ? await Process.run('reg', ['add', _runKey, '/v', _valueName(profile), '/t', 'REG_SZ', '/d', '"$exe"$extra', '/f'])
          : await Process.run('reg', ['delete', _runKey, '/v', _valueName(profile), '/f']);
      if (on && r.exitCode != 0) return 'Could not register: ${r.stderr}'.trim();
    } else if (Platform.isLinux) {
      final dir = Directory('${Platform.environment['HOME']}/.config/autostart');
      final file = File('${dir.path}/cockpitcast${profile.isEmpty ? '' : '-$profile'}.desktop');
      if (on) {
        await dir.create(recursive: true);
        await file.writeAsString('[Desktop Entry]\nType=Application\nName=CockpitCast\nExec="$exe"$extra\nX-GNOME-Autostart-enabled=true\n');
      } else if (await file.exists()) {
        await file.delete();
      }
    } else if (Platform.isMacOS) {
      final label = 'dev.cockpitcast.client${profile.isEmpty ? '' : '.$profile'}';
      final file = File('${Platform.environment['HOME']}/Library/LaunchAgents/$label.plist');
      if (on) {
        await file.parent.create(recursive: true);
        final profileArgs = profile.isEmpty ? '' : '<string>--profile</string><string>$profile</string>';
        await file.writeAsString('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
            '<plist version="1.0"><dict><key>Label</key><string>$label</string>'
            '<key>ProgramArguments</key><array><string>$exe</string>$profileArgs</array>'
            '<key>RunAtLoad</key><true/></dict></plist>\n');
      } else if (await file.exists()) {
        await file.delete();
      }
    }
  } catch (e) {
    return 'Could not change start at sign-in: $e';
  }
  return null;
}
