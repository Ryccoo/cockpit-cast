// Draws one display, fitted to its box with the aspect ratio kept (letterboxed).

import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

import 'host_connection.dart';

class DisplayView extends StatelessWidget {
  const DisplayView({super.key, required this.feed, required this.waitingText, this.showStats = false, this.name});

  final DisplayFeed feed;
  /// Shown while there is no picture (default: the id).
  final String? name;
  final String waitingText;
  final bool showStats;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: feed,
      builder: (context, _) {
        final img = feed.image;
        final video = feed.showingVideo && feed.textureId != null;
        return Stack(
          fit: StackFit.expand,
          children: [
            if (video) VideoPicture(feed: feed)
            else if (img != null) CustomPaint(painter: _FramePainter(img, brightness: feed.brightness)),
            if ((img == null && !video) || feed.stale) _WaitingNote('${name ?? feed.id.toUpperCase()}\n$waitingText'),
            if (showStats && (img != null || video))
              Positioned(
                left: 6,
                top: 6,
                child: Container(
                  color: const Color(0xAA000000),
                  padding: const EdgeInsets.all(4),
                  child: Text('${feed.id}  ${feed.width}x${feed.height}  ${feed.fps.toStringAsFixed(1)} fps${video ? '  video' : ''}', style: const TextStyle(color: Color(0xFF7CFC00), fontSize: 12, fontFamily: 'monospace')),
                ),
              ),
          ],
        );
      },
    );
  }
}

/// Why no picture comes, over the last one or where it would be. (Smaller in a small display.)
class _WaitingNote extends StatelessWidget {
  const _WaitingNote(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Center(
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            decoration: BoxDecoration(color: const Color(0xCC000000), borderRadius: BorderRadius.circular(6)),
            child: Text(text, textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFFB0B0B0), fontSize: 16)),
          ),
        ),
      );
}

/// A glass item inside a gauge layout: part of a display, fitted to its box. While no pictures arrive it shows
/// the last one and what it waits for, and a dim name when there has never been one (display not in this cockpit).
class GlassItemView extends StatelessWidget {
  const GlassItemView({super.key, required this.feed, this.waitingFor, this.crop, this.fit = BoxFit.contain, this.name});
  final DisplayFeed feed;
  final String? name;

  /// Asked when no picture came for a while: what this display waits for (null: the last picture is still right).
  final String? Function(String id)? waitingFor;
  final Rect? crop;
  final BoxFit fit;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: feed,
      builder: (context, _) {
        final img = feed.image, video = feed.showingVideo && feed.textureId != null;
        if (img == null && !video) {
          return ColoredBox(
            color: Colors.black,
            child: Center(child: Text(name ?? feed.id.toUpperCase(), style: const TextStyle(color: Color(0xFF3A3F46), fontSize: 14))),
          );
        }
        final waiting = feed.stale ? waitingFor?.call(feed.id) : null;
        return ColoredBox(
          color: Colors.black,
          child: Stack(fit: StackFit.expand, children: [
            if (video) VideoPicture(feed: feed, crop: crop, fit: fit)
            else ClipRect(child: CustomPaint(painter: _FramePainter(img!, crop: crop, fit: fit, brightness: feed.brightness))),
            if (waiting != null) _WaitingNote('${name ?? feed.id.toUpperCase()}\n$waiting'),
          ]),
        );
      },
    );
  }
}

/// The video texture of a display, fitted and cropped like [_FramePainter] draws a JPEG picture, and
/// dimmed by the cockpit's backlight level.
class VideoPicture extends StatelessWidget {
  const VideoPicture({super.key, required this.feed, this.crop, this.fit = BoxFit.contain});
  final DisplayFeed feed;
  final Rect? crop;
  final BoxFit fit;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      final size = box.biggest;
      final iw = feed.width.toDouble(), ih = feed.height.toDouble();
      if (iw <= 0 || ih <= 0 || !size.isFinite || size.isEmpty) return const SizedBox.expand();
      final c = crop;
      final src = c == null ? Rect.fromLTWH(0, 0, iw, ih) : Rect.fromLTWH(c.left * iw, c.top * ih, c.width * iw, c.height * ih);
      final fitted = applyBoxFit(fit, src.size, size);
      final dst = Alignment.center.inscribe(fitted.destination, Offset.zero & size);
      final from = Alignment.center.inscribe(fitted.source, src);
      final sx = dst.width / from.width, sy = dst.height / from.height;
      final b = feed.brightness;
      return Stack(children: [
        Positioned.fromRect(
          rect: dst,
          child: ClipRect(
            child: Stack(clipBehavior: Clip.none, children: [
              Positioned(
                left: -from.left * sx,
                top: -from.top * sy,
                width: iw * sx,
                height: ih * sy,
                child: Texture(textureId: feed.textureId!, filterQuality: FilterQuality.medium),
              ),
            ]),
          ),
        ),
        if (b < 1) Positioned.fromRect(rect: dst, child: ColoredBox(color: Color.fromRGBO(0, 0, 0, 1 - b))),
      ]);
    });
  }
}

class _FramePainter extends CustomPainter {
  _FramePainter(this.image, {this.crop, this.fit = BoxFit.contain, this.brightness = 1});
  final ui.Image image;
  final Rect? crop;
  final BoxFit fit;

  /// The cockpit's backlight level for this display (0-1): the picture's colours are multiplied by it.
  final double brightness;

  @override
  void paint(Canvas canvas, Size size) {
    final iw = image.width.toDouble(), ih = image.height.toDouble();
    final c = crop;
    final src = c == null ? Rect.fromLTWH(0, 0, iw, ih) : Rect.fromLTWH(c.left * iw, c.top * ih, c.width * iw, c.height * ih);
    final fitted = applyBoxFit(fit, src.size, size);
    final dst = Alignment.center.inscribe(fitted.destination, Offset.zero & size);
    final from = Alignment.center.inscribe(fitted.source, src);
    final paint = Paint()..filterQuality = FilterQuality.medium;
    if (brightness < 1) {
      final b = brightness;
      paint.colorFilter = ColorFilter.matrix([b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, 1, 0]);
    }
    canvas.drawImageRect(image, from, dst, paint);
  }

  @override
  bool shouldRepaint(_FramePainter old) => old.image != image || old.crop != crop || old.fit != fit || old.brightness != brightness;
}
