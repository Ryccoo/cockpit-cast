// Draws a gauge layout: the whole layout is scaled to fit the screen (keeping its shape). A gauge is
// redrawn only when a value it shows has changed (GaugePainter.stale), at most 60 times a second (or
// fewer: LayoutView.redrawsPerSecond);
// while nothing changes (parked, paused, steady cruise) nothing is redrawn and no frames are asked for.
// Glass items show a captured display (or part of one) from the host, next to the steam gauges. Button
// items press a cockpit control. Components (components.dart) are what people built themselves.

import 'dart:async';
import 'dart:convert';

import 'package:flutter/gestures.dart';
import 'package:flutter/scheduler.dart';
import 'package:material_ui/material_ui.dart';

import 'bezel.dart';
import 'components.dart';
import 'display_view.dart';
import 'log.dart';
import 'gauges/gauge_base.dart';
import 'gauges/gauge_values.dart';
import 'gauges/instruments.dart';
import 'host_connection.dart';
import 'overlay_gesture.dart';
import 'protocol.dart';
import 'touch_area.dart';

class LayoutView extends StatefulWidget {
  const LayoutView({super.key, required this.layout, required this.values, this.feedFor, this.nameFor, this.waitingFor, this.onPress, this.onHold, this.onRelease, this.pictures, this.drops = 0, this.canPress = false, this.takesTouch, this.onTouch, this.onZoom, this.knobs = const KnobOptions(), this.redrawsPerSecond = 60});
  final GaugeLayout layout;
  final GaugeValues values;

  /// At most this many redraws a second for moving gauges (the "steam gauge smoothness" setting).
  final int redrawsPerSecond;

  /// Pictures for glass items (null: glass items show their name only).
  final DisplayFeed Function(String id)? feedFor;
  /// Display names from the host, for glass items whose display is not in the cockpit.
  final String? Function(String id)? nameFor;
  /// What a glass item waits for whose pictures stopped (see [GlassItemView.waitingFor]).
  final String? Function(String id)? waitingFor;

  /// Button items: send this cockpit event (null: buttons do nothing).
  /// A key, knob or component was touched: the events of one touch.
  final void Function(List<String> events)? onPress;

  /// Components: a control held down (its id, the events that press it, the ones that let go), and let go.
  final void Function(String id, List<String> down, List<String> up)? onHold;
  final void Function(String id)? onRelease;
  final ComponentPictures? pictures;

  /// Changes when the connection to the host was lost: what a finger holds on a component ends then.
  final int drops;

  /// Glass items: does this display take a finger, and where its touches go.
  final bool Function(String display)? takesTouch;
  final TouchSender? onTouch;
  final ZoomSender? onZoom;

  /// How knobs behave on this device (selection time, drag anywhere, tap to deselect).
  final KnobOptions knobs;

  /// Would a press reach the cockpit? Buttons are dimmed when not (they still send, so the host can say why).
  final bool canPress;

  @override
  State<LayoutView> createState() => _LayoutViewState();
}

/// Tells one gauge to redraw.
class _Redraw extends ChangeNotifier {
  void fire() => notifyListeners();
}

class _LayoutViewState extends State<LayoutView> with SingleTickerProviderStateMixin {
  late GaugeLayout _layout = widget.layout; // what is shown

  // Runs only while gauges change: started by new data ([_wake]), stopped once nothing has changed for
  // a few frames. Each frame it redraws just the gauges that are stale.
  late final Ticker _ticker;
  final Map<String, LivePainter> _painters = {};
  final Map<String, _Redraw> _redraws = {};
  final _clock = Stopwatch()..start();
  Duration? _lastRedraw;
  int _quietFrames = 0;
  // Waits out the time to the next allowed redraw (fewer redraws than the screen has frames).
  Timer? _resume;
  bool _resumed = false; // the next frame comes from [_resume]: it may redraw a little early
  // Also looks once in a while without new data: the "no data" flag appears when data stops.
  Timer? _check;
  // Redraw rounds counted for the log (once a minute).
  int _rounds = 0;
  Duration _roundsSince = Duration.zero;
  late final _knobs = KnobSelection(widget.knobs); // the knob drags anywhere on the layout turn
  int _changes = 0; // of the layout: components start again, so nothing stays held on one

  @override
  void initState() {
    super.initState();
    _ticker = createTicker(_onFrame);
    widget.values.addListener(_wake);
    widget.pictures?.addListener(_wake);
    _check = Timer.periodic(const Duration(milliseconds: 500), (_) => _wake());
  }

  /// New data (or the periodic look): start the frames only if a gauge actually has to change. Asking
  /// for a frame makes the whole window draw again, so data with the same values (parked, paused) asks
  /// for none.
  void _wake() {
    if (_ticker.isActive || _resume != null || !mounted || !_painters.values.any((p) => p.stale)) return;
    _quietFrames = 0;
    _ticker.start();
  }

  void _onFrame(Duration _) {
    final now = _clock.elapsed;
    _countRound(now, false);
    // At most [LayoutView.redrawsPerSecond] redraws a second (60: also on faster monitors). The 1 ms
    // slack keeps a 60 Hz screen from skipping every other frame.
    final gap = Duration(microseconds: 1000000 ~/ widget.redrawsPerSecond.clamp(1, 60) - 1000);
    final last = _lastRedraw;
    if (!_resumed && last != null && now - last < gap) {
      return _rest(gap, gap - (now - last)); // too early
    }
    _resumed = false;
    var any = false;
    for (final e in _painters.entries) {
      if (e.value.stale) {
        _redraws[e.key]?.fire();
        any = true;
      }
    }
    if (any) {
      _lastRedraw = now;
      _quietFrames = 0;
      _countRound(now, true);
      if (widget.redrawsPerSecond <= 30) _rest(gap, gap); // (more: a timer is not exact enough to leave out single frames)
    } else if (++_quietFrames >= 3) {
      _ticker.stop();
    }
  }

  /// Asks for no frames for a while: every frame draws the whole window again, even when no gauge changes in it. Timers
  /// fire late (Windows: up to ~15 ms), so it wakes about a frame early and takes the next frame whenever it comes.
  void _rest(Duration gap, Duration time) {
    _ticker.stop();
    final early = gap ~/ 3 < const Duration(milliseconds: 12) ? gap ~/ 3 : const Duration(milliseconds: 12);
    final wait = time - early;
    _resume = Timer(wait.isNegative ? Duration.zero : wait, () {
      _resume = null;
      _resumed = true;
      _wake();
    });
  }

  void _countRound(Duration now, bool redraw) {
    if (redraw) _rounds++;
    final span = now - _roundsSince;
    if (span < const Duration(minutes: 1)) return;
    AppLog.info('gauges', 'redraws: ${(_rounds / span.inMilliseconds * 1000).toStringAsFixed(1)} a second (up to ${widget.redrawsPerSecond})');
    _rounds = 0;
    _roundsSince = now;
  }

  @override
  void didUpdateWidget(LayoutView old) {
    super.didUpdateWidget(old);
    if (old.values != widget.values) {
      old.values.removeListener(_wake);
      widget.values.addListener(_wake);
    }
    if (old.pictures != widget.pictures) {
      old.pictures?.removeListener(_wake);
      widget.pictures?.addListener(_wake);
    }
    // The host sends all layouts again when any one is saved: only a change to this one counts. (Otherwise the one from
    // before stays in use: with new options, plates, texts and keys would be painted again.)
    if (!identical(old.layout, widget.layout) && !_sameLayout(_layout, widget.layout)) {
      _layout = widget.layout;
      for (final p in _painters.values) {
        p.dispose();
      }
      _painters.clear(); // options may have changed (new painters draw on their first build)
      _changes++;
      _knobs.clear(null, false); // knobs may have moved or gone (like local screens); they are rebuilt now
    }
    if (old.knobs != widget.knobs) {
      _knobs.options = widget.knobs;
      _knobs.keepAlive(); // a new time for the selected knob, from now (as local screens do)
    }
  }

  @override
  void dispose() {
    widget.values.removeListener(_wake);
    widget.pictures?.removeListener(_wake);
    _check?.cancel();
    _resume?.cancel();
    _ticker.dispose();
    for (final r in _redraws.values) {
      r.dispose();
    }
    for (final p in _painters.values) {
      p.dispose();
    }
    _knobs.dispose();
    super.dispose();
  }

  LivePainter _painterFor(LayoutGauge g, String itemKey) {
    final key = '$itemKey|${g.type}';
    final redraw = _redraws[key] ??= _Redraw();
    if (g.type == 'component') return _painters[key] ??= componentPainter(g.options, widget.values, widget.pictures, redraw);
    return _painters[key] ??= makeGauge(g.type, widget.values, g.options, redraw) ?? _UnknownGauge(widget.values, g.type, redraw);
  }

  @override
  Widget build(BuildContext context) {
    final l = _layout;
    return LayoutBuilder(builder: (context, c) {
      final scale = (c.maxWidth / l.width) < (c.maxHeight / l.height) ? c.maxWidth / l.width : c.maxHeight / l.height;
      final ox = (c.maxWidth - l.width * scale) / 2, oy = (c.maxHeight - l.height * scale) / 2;
      return KnobDragArea(selection: _knobs, child: Stack(children: [
        for (final (g, key) in _keyed(l.gauges))
          Positioned(
            key: key, // an item keeps its state (a knob's ring, its selection) when others are added or removed
            left: ox + g.x * scale,
            top: oy + g.y * scale,
            width: g.w * scale,
            height: g.h * scale,
            child: RepaintBoundary(
                child: switch (g.type) {
              'glass' => _glass(g),
              'button' => ButtonItem(options: g.options, onPress: widget.onPress, dim: !widget.canPress),
              'knob' => KnobItem(options: g.options, onPress: widget.onPress, selection: _knobs),
              // Drawn only: touches go through to keys under them (labels overlap some keys).
              'panel' => IgnorePointer(child: CustomPaint(painter: PanelPainter(g.options))),
              'label' => IgnorePointer(child: CustomPaint(painter: LabelPainter(g.options, scale))),
              'component' => ComponentItem(key: ValueKey(_changes), id: key.value, options: g.options, painter: _painterFor(g, key.value), values: widget.values, onPress: widget.onPress, onHold: widget.onHold, onRelease: widget.onRelease, drops: widget.drops, selection: _knobs),
              _ => IgnorePointer(child: CustomPaint(painter: _painterFor(g, key.value))),
            }),
          ),
      ]));
    });
  }

  static bool _sameLayout(GaugeLayout a, GaugeLayout b) => identical(a, b) || jsonEncode(a.toJson()) == jsonEncode(b.toJson());

  /// Each item with a key from its id (ids are not checked to be unique: a repeated one gets "#2", "#3").
  static List<(LayoutGauge, ValueKey<String>)> _keyed(List<LayoutGauge> gauges) {
    final seen = <String, int>{};
    return [
      for (final g in gauges)
        (g, ValueKey(switch (seen[g.id] = (seen[g.id] ?? 0) + 1) { 1 => g.id, final n => '${g.id}#$n' })),
    ];
  }

  /// (A display that takes no touches lets them through to keys under it, as in the browser.)
  Widget _glass(LayoutGauge g) {
    final id = '${g.options['display'] ?? ''}';
    final feed = widget.feedFor?.call(id);
    if (feed == null || id.isEmpty) return const IgnorePointer(child: ColoredBox(color: Colors.black));
    final crop = glassCrop(g.options), fit = glassFit(g.options), send = widget.onTouch, zoom = widget.onZoom;
    final view = GlassItemView(feed: feed, waitingFor: widget.waitingFor, crop: crop, fit: fit, name: widget.nameFor?.call(id));
    if (send == null || zoom == null || !(widget.takesTouch?.call(id) ?? false)) return IgnorePointer(child: view);
    return TouchArea(feed: feed, onTouch: send, onZoom: zoom, canPress: widget.canPress, turnsKnob: () => _knobs.wantsDrag, crop: crop, fit: fit, child: view);
  }
}

/// A layout button: presses its cockpit event on touch (at once, not on release, like a real key) and
/// shows pushed in briefly. Drawn as a bezel key (bezel.dart), like the editor's.
class ButtonItem extends StatefulWidget {
  const ButtonItem({super.key, required this.options, this.onPress, this.dim = false});
  final Map<String, dynamic> options;
  final void Function(List<String> events)? onPress;
  final bool dim;

  @override
  State<ButtonItem> createState() => _ButtonItemState();
}

class _ButtonItemState extends State<ButtonItem> {
  bool _pressed = false;
  Timer? _release;

  @override
  void dispose() {
    _release?.cancel();
    super.dispose();
  }

  void _down(PointerDownEvent e) {
    ControlTouches.take(e); // pressing it twice fast is not the screen's double tap
    if (e.kind == PointerDeviceKind.mouse && e.buttons != kPrimaryMouseButton) return; // right-click: the overlay, not the key
    final event = '${widget.options['event'] ?? ''}';
    if (event.isNotEmpty) widget.onPress?.call([event]);
    _release?.cancel();
    setState(() => _pressed = true);
    _release = Timer(const Duration(milliseconds: 150), () => mounted ? setState(() => _pressed = false) : null);
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      onPointerDown: _down,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {},
        child: CustomPaint(painter: KeyPainter(widget.options, pressed: _pressed, dim: widget.dim), size: Size.infinite),
      ),
    );
  }
}

/// The part of the picture a glass item shows, as fractions (null: all of it).
Rect? glassCrop(Map<String, dynamic> o) {
  final c = o['crop'];
  if (c is! Map) return null;
  double v(String k, double d) => ((c[k] as num?)?.toDouble() ?? d).clamp(0.0, 1.0);
  final r = Rect.fromLTWH(v('x', 0), v('y', 0), v('w', 1), v('h', 1));
  return r.width < 0.01 || r.height < 0.01 ? null : r;
}

BoxFit glassFit(Map<String, dynamic> o) => switch (o['fit']) {
      'cover' => BoxFit.cover,
      'fill' => BoxFit.fill,
      _ => BoxFit.contain,
    };

class _UnknownGauge extends GaugePainter {
  _UnknownGauge(GaugeValues v, this.type, Listenable r) : super(v, const {}, r);
  final String type;

  @override
  void drawFace(Canvas c) {

    drawText(c, 'unknown gauge\n$type', Offset.zero, 22, color: kRed);
  }

  @override
  void drawDynamic(Canvas c) {}
}
