// Draws a gauge layout: the whole layout is scaled to fit the screen (keeping its shape) and every
// gauge is repainted on each screen refresh with smoothed values. Glass items show a captured display
// (or part of one) from the host, next to the steam gauges. Button items press a cockpit control.

import 'dart:async';

import 'package:flutter/scheduler.dart';
import 'package:material_ui/material_ui.dart';

import 'display_view.dart';
import 'gauges/gauge_base.dart';
import 'gauges/gauge_values.dart';
import 'gauges/instruments.dart';
import 'host_connection.dart';
import 'protocol.dart';

class LayoutView extends StatefulWidget {
  const LayoutView({super.key, required this.layout, required this.values, this.feedFor, this.nameFor, this.onPress, this.canPress = false});
  final GaugeLayout layout;
  final GaugeValues values;

  /// Pictures for glass items (null: glass items show their name only).
  final DisplayFeed Function(String id)? feedFor;
  /// Display names from the host, for glass items whose display is not in the cockpit.
  final String? Function(String id)? nameFor;

  /// Button items: send this cockpit event (null: buttons do nothing).
  final void Function(String event)? onPress;

  /// Would a press reach the cockpit? Buttons are dimmed when not (they still send, so the host can say why).
  final bool canPress;

  @override
  State<LayoutView> createState() => _LayoutViewState();
}

class _LayoutViewState extends State<LayoutView> with SingleTickerProviderStateMixin {
  late final Ticker _ticker;
  final _frame = ValueNotifier<int>(0);
  final Map<String, GaugePainter> _painters = {};

  @override
  void initState() {
    super.initState();
    _ticker = createTicker((_) => _frame.value++)..start();
  }

  @override
  void didUpdateWidget(LayoutView old) {
    super.didUpdateWidget(old);
    if (old.layout != widget.layout) _painters.clear(); // options may have changed
  }

  @override
  void dispose() {
    _ticker.dispose();
    _frame.dispose();
    super.dispose();
  }

  GaugePainter? _painterFor(LayoutGauge g) {
    final key = '${g.id}|${g.type}';
    return _painters[key] ??= makeGauge(g.type, widget.values, g.options, _frame) ?? _UnknownGauge(widget.values, g.type, _frame);
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.layout;
    return LayoutBuilder(builder: (context, c) {
      final scale = (c.maxWidth / l.width) < (c.maxHeight / l.height) ? c.maxWidth / l.width : c.maxHeight / l.height;
      final ox = (c.maxWidth - l.width * scale) / 2, oy = (c.maxHeight - l.height * scale) / 2;
      return Stack(children: [
        for (final g in l.gauges)
          Positioned(
            left: ox + g.x * scale,
            top: oy + g.y * scale,
            width: g.w * scale,
            height: g.h * scale,
            child: RepaintBoundary(
                child: switch (g.type) {
              'glass' => _glass(g),
              'button' => ButtonItem(options: g.options, onPress: widget.onPress, dim: !widget.canPress),
              _ => CustomPaint(painter: _painterFor(g)),
            }),
          ),
      ]);
    });
  }

  Widget _glass(LayoutGauge g) {
    final id = '${g.options['display'] ?? ''}';
    final feed = widget.feedFor?.call(id);
    if (feed == null || id.isEmpty) return const ColoredBox(color: Colors.black);
    return GlassItemView(feed: feed, crop: glassCrop(g.options), fit: glassFit(g.options), name: widget.nameFor?.call(id));
  }
}

/// A layout button: presses its cockpit event on touch (at once, not on release, like a real key) and
/// lights up briefly. Same look as the editor's (host/public/gauges.js drawButton).
class ButtonItem extends StatefulWidget {
  const ButtonItem({super.key, required this.options, this.onPress, this.dim = false});
  final Map<String, dynamic> options;
  final void Function(String event)? onPress;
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

  void _down(PointerDownEvent _) {
    final event = '${widget.options['event'] ?? ''}';
    if (event.isNotEmpty) widget.onPress?.call(event);
    _release?.cancel();
    setState(() => _pressed = true);
    _release = Timer(const Duration(milliseconds: 150), () => mounted ? setState(() => _pressed = false) : null);
  }

  @override
  Widget build(BuildContext context) {
    final o = widget.options;
    final label = '${o['label'] ?? o['event'] ?? ''}';
    final round = o['round'] == true;
    return Listener(
      onPointerDown: _down,
      // Takes the tap, so pressing a button does not also open the screen's overlay bar.
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {},
        child: LayoutBuilder(builder: (context, c) {
          final size = (c.maxHeight * 0.4).clamp(8.0, (c.maxWidth * 0.9) / (label.length * 0.62).clamp(1, 1000));
          return DecoratedBox(
            decoration: BoxDecoration(
              color: _pressed ? const Color(0xFF55616D) : const Color(0xFF2A2E33),
              border: Border.all(color: _pressed ? const Color(0xFFA9BCCF) : const Color(0xFF4A5058), width: 2),
              shape: round ? BoxShape.circle : BoxShape.rectangle,
              borderRadius: round ? null : BorderRadius.circular((c.biggest.shortestSide / 4).clamp(0, 10)),
            ),
            child: Center(
              child: Text(label,
                  maxLines: 1,
                  overflow: TextOverflow.clip,
                  style: TextStyle(color: widget.dim ? const Color(0xFF7A8088) : const Color(0xFFF0EEE8), fontSize: size, fontWeight: FontWeight.w600)),
            ),
          );
        }),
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
