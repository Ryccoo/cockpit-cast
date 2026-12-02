// Full-screen viewer. Shows, depending on Settings.mode:
//   screen:   whatever the host assigns to this screen (glass display or steam-gauge layout), switching
//             automatically when the aircraft changes;
//   displays: the chosen glass displays side by side;
//   layout:   one gauge layout.
// Without a host address it finds the host on the network (kiosk boxes need no keyboard).
// The overlay (status, back): hold anywhere that is not a key or knob for 2 s (a ring fills meanwhile), or
// right-click. A tap opens it only where there is nothing to press (no layout with keys or knobs), so a
// key missed by a millimetre does not cover the cockpit.

import 'dart:async';
import 'dart:io';

import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'about.dart';
import 'discovery.dart';
import 'display_view.dart';
import 'host_connection.dart';
import 'layout_view.dart';
import 'protocol.dart';
import 'settings.dart';

class DisplaysScreen extends StatefulWidget {
  const DisplaysScreen({super.key, required this.settings});
  final Settings settings;

  @override
  State<DisplaysScreen> createState() => _DisplaysScreenState();
}

class _DisplaysScreenState extends State<DisplaysScreen> with SingleTickerProviderStateMixin {
  static const _holdTime = Duration(seconds: 2);
  late final AnimationController _hold = AnimationController(vsync: this, duration: _holdTime);
  Offset? _holdAt; // where the finger is held, while the ring fills
  bool _hasControls = false; // the shown layout has keys or knobs: taps do not open the overlay
  HostConnection? conn;
  bool overlay = false;
  Timer? _hideOverlay;
  Timer? _discoverRetry;
  String _discoverText = 'Looking for the CockpitCast host on the network...';

  Settings get s => widget.settings;
  OutputConfig get o => s.output;

  @override
  void initState() {
    super.initState();
    WakelockPlus.enable().catchError((_) {});
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky).catchError((_) {});
    if (s.discover) {
      _discover();
    } else {
      _connect(s.host!, s.port);
    }
  }

  Future<void> _discover() async {
    try {
      final hosts = await discoverHosts();
      if (!mounted) return;
      if (hosts.isNotEmpty) {
        if (hosts.length > 1) _discoverText = 'Several hosts found; using ${hosts.first.name}';
        _connect(hosts.first.address, hosts.first.port);
        return;
      }
      setState(() => _discoverText = 'No CockpitCast host found yet. Is the host running on the sim PC?\nSearching again...');
    } catch (_) {
      if (!mounted) return;
      setState(() => _discoverText = 'Network search is not available on this device.\nStart the app with --host <address>.');
    }
    _discoverRetry = Timer(const Duration(seconds: 3), _discover);
  }

  void _connect(String host, int port) {
    setState(() {
      conn = HostConnection(
        host: host,
        port: port,
        clientName: s.clientName,
        maxFps: s.maxFps,
        info: {'device': s.clientName, 'deviceId': s.deviceId, 'window': 'Window ${s.outputIndex + 1}', 'role': 'display', 'version': appVersion, 'platform': Platform.operatingSystem},
      )..start();
    });
  }

  @override
  void dispose() {
    _hideOverlay?.cancel();
    _hold.dispose();
    _discoverRetry?.cancel();
    conn?.dispose();
    WakelockPlus.disable().catchError((_) {});
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge).catchError((_) {});
    super.dispose();
  }

  void _holdStart(Offset at) {
    setState(() => _holdAt = at);
    _hold.forward(from: 0);
  }

  void _holdEnd() {
    _hold.stop();
    if (_holdAt != null) setState(() => _holdAt = null);
  }

  /// The ring under a held finger. Shows only after a quarter of the time, so taps draw nothing.
  Widget _holdRing() => Positioned(
        left: _holdAt!.dx - 36,
        top: _holdAt!.dy - 36,
        width: 72,
        height: 72,
        child: IgnorePointer(
          child: AnimatedBuilder(
            animation: _hold,
            builder: (context, _) => _hold.value < 0.25
                ? const SizedBox.shrink()
                : CircularProgressIndicator(value: (_hold.value - 0.25) / 0.75, strokeWidth: 6, color: Colors.white70, backgroundColor: Colors.white12),
          ),
        ),
      );

  void _toggleOverlay() {
    setState(() => overlay = !overlay);
    _hideOverlay?.cancel();
    if (overlay) _hideOverlay = Timer(const Duration(seconds: 8), () => mounted ? setState(() => overlay = false) : null);
  }

  /// The host's name for a display (e.g. "KX155A 1"), or null when the host does not list it.
  String? _nameOf(HostConnection c, String id) {
    for (final d in c.displays) {
      if (d.id == id) return d.name;
    }
    return null;
  }

  String _waitingText(HostConnection c, {bool forGlass = true}) {
    switch (c.state) {
      case LinkState.connecting:
        return 'Connecting to ${c.host}...';
      case LinkState.disconnected:
        return '${c.lastError ?? 'Disconnected'}\nRetrying...';
      case LinkState.connected:
        final st = c.status;
        if (!st.simConnected) return 'Waiting for the sim';
        if (!st.inFlight) return 'Waiting for a flight';
        if (!forGlass) return 'Waiting for gauge data';
        if (!st.captureConnected) {
          return switch (st.injector) {
            'stabilizing' => 'Starting capture shortly',
            'failed' => 'Capture could not start (see host log)',
            'no-dll' || 'no-injector' => 'Capture is not installed on the host',
            _ => 'Waiting for capture',
          };
        }
        return 'Waiting for frames';
    }
  }

  bool _useRow(BoxConstraints c, int n) {
    switch (o.split) {
      case SplitLayout.row:
        return true;
      case SplitLayout.column:
        return false;
      case SplitLayout.auto:
        // Pick whichever split gives each display more area for a 4:3 picture.
        double area(double w, double h) {
          final scale = (w / 4 < h / 3) ? w / 4 : h / 3;
          return scale * scale;
        }

        return area(c.maxWidth / n, c.maxHeight) >= area(c.maxWidth, c.maxHeight / n);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = conn;
    return Scaffold(
      backgroundColor: Colors.black,
      body: RawGestureDetector(
        behavior: HitTestBehavior.opaque,
        gestures: {
          TapGestureRecognizer: GestureRecognizerFactoryWithHandlers<TapGestureRecognizer>(
            () => TapGestureRecognizer(),
            (r) => r
              ..onTap = () {
                if (!_hasControls || overlay) _toggleOverlay(); // closing it is always fine
              }
              ..onSecondaryTap = _toggleOverlay,
          ),
          LongPressGestureRecognizer: GestureRecognizerFactoryWithHandlers<LongPressGestureRecognizer>(
            () => LongPressGestureRecognizer(duration: _holdTime),
            (r) {
              r.onLongPressDown = (d) => _holdStart(d.localPosition);
              r.onLongPressCancel = _holdEnd;
              r.onLongPress = () {
                _holdEnd();
                if (!overlay) _toggleOverlay();
              };
            },
          ),
        },
        child: Stack(fit: StackFit.expand, children: [
          c == null
              ? Stack(fit: StackFit.expand, children: [_message(_discoverText), if (overlay) _overlayBar(context, null)])
              : ListenableBuilder(listenable: c, builder: (context, _) => _content(context, c)),
          if (_holdAt != null) _holdRing(),
        ]),
      ),
    );
  }

  Widget _content(BuildContext context, HostConnection c) {
    final identify = c.identifyUntil != null && DateTime.now().isBefore(c.identifyUntil!);
    // Paused from the host: draw nothing (the host sends nothing meanwhile).
    if (c.paused) {
      return Stack(fit: StackFit.expand, children: [
        _message('Paused from the sim PC\n(CockpitCast monitor page: Resume)'),
        if (identify) _identifyCard(c),
        if (overlay) _overlayBar(context, c),
      ]);
    }
    // Decide what to show, then keep the host subscriptions in line with it.
    List<String> displays = const [];
    GaugeLayout? layout;
    String? missing;
    String? waiting;
    switch (o.mode) {
      case ContentMode.displays:
        displays = o.displays;
      case ContentMode.layout:
        layout = c.layout(o.layoutId);
        if (layout == null && c.state == LinkState.connected) missing = 'Layout "${o.layoutId}" is not on the host';
      case ContentMode.screen:
        final info = c.screen(o.screen);
        if (info == null) {
          waiting = c.state == LinkState.connected ? 'The host has no screen "${o.screen}"' : _waitingText(c);
        } else if (info.kind == 'display' && info.target != null) {
          displays = [info.target!];
        } else if (info.kind == 'layout' && info.target != null) {
          layout = c.layout(info.target!);
          if (layout == null) missing = 'Layout "${info.target}" is not on the host';
        } else {
          waiting = c.state == LinkState.connected ? '${_waitingText(c)}\n(${info.name}: deciding glass or steam)' : _waitingText(c);
        }
    }
    // Glass items in a layout need their displays' frames too.
    final glassIds = [
      for (final g in layout?.gauges ?? const <LayoutGauge>[])
        if (g.type == 'glass' && '${g.options['display'] ?? ''}'.isNotEmpty) '${g.options['display']}',
    ];
    c.want({...displays, ...glassIds});
    c.setShows(switch (o.mode) {
      ContentMode.screen => 'screen ${o.screen}${layout != null ? ': ${layout.name}' : displays.isNotEmpty ? ': ${displays.map((id) => _nameOf(c, id) ?? id).join(', ')}' : ''}',
      ContentMode.displays => displays.map((id) => _nameOf(c, id) ?? id).join(', '),
      ContentMode.layout => 'layout ${layout?.name ?? o.layoutId}',
    });
    c.wantData(layout != null && layout.gauges.any((g) => g.type != 'glass'));
    _hasControls = layout != null && layout.gauges.any((g) => g.type == 'button' || g.type == 'knob');

    Widget body;
    if (layout != null) {
      body = LayoutView(key: ValueKey(layout.id), layout: layout, values: c.gaugeValues, feedFor: c.feed, nameFor: (id) => _nameOf(c, id), onPress: c.press, canPress: c.canPress);
    } else if (displays.isNotEmpty) {
      body = LayoutBuilder(builder: (context, box) {
        final views = [
          for (final id in displays) Expanded(child: DisplayView(feed: c.feed(id), waitingText: _waitingText(c), showStats: overlay, name: _nameOf(c, id))),
        ];
        return _useRow(box, displays.length) ? Row(children: views) : Column(children: views);
      });
    } else {
      body = _message(missing ?? waiting ?? _waitingText(c));
    }
    if (s.hideCursor) body = MouseRegion(cursor: SystemMouseCursors.none, child: body);
    final refused = c.pressRefusedUntil != null && DateTime.now().isBefore(c.pressRefusedUntil!) ? c.pressRefused : null;
    return Stack(fit: StackFit.expand, children: [body, if (identify) _identifyCard(c), if (refused != null) _refusedNote(refused), if (overlay) _overlayBar(context, c)]);
  }

  /// Why a button press did not reach the cockpit (control off, device not allowed, no flight), for 4 s.
  Widget _refusedNote(String text) => Positioned(
        left: 24,
        right: 24,
        top: 24,
        child: IgnorePointer(
          child: Center(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
              decoration: BoxDecoration(color: const Color(0xEE2A1D1D), border: Border.all(color: const Color(0xFFC0504D), width: 2), borderRadius: BorderRadius.circular(10)),
              child: Text(text, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 18)),
            ),
          ),
        ),
      );

  /// Large name card, from Identify on the host's monitor page.
  Widget _identifyCard(HostConnection c) => Center(
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 36, vertical: 24),
          decoration: BoxDecoration(color: const Color(0xFF1D2A22), border: Border.all(color: const Color(0xFF3BA55C), width: 3), borderRadius: BorderRadius.circular(16)),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(s.clientName, style: const TextStyle(color: Colors.white, fontSize: 44, fontWeight: FontWeight.bold)),
            const SizedBox(height: 8),
            Text('Window ${s.outputIndex + 1}  ·  ${o.mode == ContentMode.screen ? 'screen ${o.screen}' : o.mode.name}', style: const TextStyle(color: Color(0xFFB8D8C4), fontSize: 24)),
          ]),
        ),
      );

  Widget _message(String text) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(text, textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFFB0B0B0), fontSize: 18)),
        ),
      );

  Widget _overlayBar(BuildContext context, HostConnection? c) {
    String text;
    if (c == null) {
      text = 'Searching for the host';
    } else {
      final st = c.status;
      final sim = !st.simConnected ? 'sim not running' : (st.inFlight ? 'in flight${st.paused ? ' (paused)' : ''}${st.aircraft != null ? ': ${st.aircraft}' : ''}' : 'in menus');
      final what = switch (o.mode) {
        ContentMode.screen => 'screen ${o.screen}${c.screen(o.screen) != null ? ' (${c.screen(o.screen)!.mode})' : ''}',
        ContentMode.displays => o.displays.join('+'),
        ContentMode.layout => 'layout ${o.layoutId}',
      };
      text = '${c.hostName ?? c.host}  ·  ${c.state.name}  ·  $what  ·  $sim';
    }
    return Positioned(
      left: 0,
      right: 0,
      bottom: 0,
      child: Container(
        color: const Color(0xDD101010),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        child: Row(
          children: [
            if (s.isChild)
              Text('Window ${s.outputIndex + 1} · settings are in window 1', style: const TextStyle(color: Colors.white70))
            else
              TextButton.icon(
                icon: const Icon(Icons.settings, color: Colors.white),
                label: const Text('Settings', style: TextStyle(color: Colors.white)),
                onPressed: () => Navigator.of(context).maybePop(),
              ),
            const SizedBox(width: 12),
            Expanded(child: Text(text, style: const TextStyle(color: Colors.white70), overflow: TextOverflow.ellipsis)),
          ],
        ),
      ),
    );
  }
}
