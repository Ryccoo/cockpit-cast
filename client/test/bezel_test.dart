// Text and plates of a layout (lib/bezel.dart): their colour, and several lines of text. host/public/gauges.js draws the same.
import 'dart:ui' as ui;

import 'package:cockpitcast/bezel.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/layout_view.dart';
import 'package:cockpitcast/protocol.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

/// Paints on [size] and returns the colour of each pixel (0 where nothing is drawn).
Future<int Function(int x, int y)> paint(CustomPainter p, Size size) async {
  final rec = ui.PictureRecorder();
  p.paint(Canvas(rec), size);
  final img = await rec.endRecording().toImage(size.width.toInt(), size.height.toInt());
  final data = (await img.toByteData())!;
  img.dispose();
  return (x, y) {
    final i = (y * size.width.toInt() + x) * 4;
    return data.getUint8(i + 3) == 0 ? 0 : 0xFF000000 | data.getUint8(i) << 16 | data.getUint8(i + 1) << 8 | data.getUint8(i + 2);
  };
}

void main() {
  const box = Size(200, 100);

  /// The rows with something on them, as [first, last] of each run.
  List<List<int>> bands(int Function(int, int) at) {
    final out = <List<int>>[];
    for (var y = 0; y < 100; y++) {
      if (!Iterable<int>.generate(200).any((x) => at(x, y) != 0)) continue;
      if (out.isNotEmpty && out.last[1] == y - 1) {
        out.last[1] = y;
      } else {
        out.add([y, y]);
      }
    }
    return out;
  }

  test('a text in one line, in several, and one that is too wide', () async {
    final one = bands(await paint(LabelPainter({'text': 'HHH', 'size': 20}, 1), box));
    expect(one.length, 1);
    final two = bands(await paint(LabelPainter({'text': 'HHH\nHHH', 'size': 20}, 1), box));
    expect(two.length, 2);
    expect(two[1][0] - two[0][0], closeTo(24, 1), reason: 'a line is 1.2 times the size');
    expect((two[0][0] + two[1][1]) / 2, closeTo((one[0][0] + one[0][1]) / 2, 1.5), reason: 'both around the middle');
    final wide = bands(await paint(LabelPainter({'text': 'H\n${'H' * 40}', 'size': 20}, 1), box));
    expect(wide[0][1] - wide[0][0], lessThan(one[0][1] - one[0][0]), reason: 'all lines in one size');
    expect(bands(await paint(LabelPainter({'text': '', 'size': 20}, 1), box)), isEmpty);
  });

  test('a text in a colour of its own', () async {
    Future<Set<int>> colors(Map<String, dynamic> o) async {
      final at = await paint(LabelPainter({'text': 'HHH', 'size': 60, ...o}, 1), box);
      return {for (var y = 0; y < 100; y++) for (var x = 0; x < 200; x++) at(x, y)};
    }

    expect(await colors({}), contains(0xFFF4F4F2));
    expect(await colors({'color': '#ff8000'}), allOf(contains(0xFFFF8000), isNot(contains(0xFFF4F4F2))));
    expect(await colors({'color': 'orange'}), contains(0xFFF4F4F2), reason: 'only #rrggbb is a colour');
  });

  test('a plate and a frame: the usual colours, or lighter and darker ones of its own', () async {
    Future<List<int>> ends(Map<String, dynamic> o) async {
      final at = await paint(PanelPainter(o), box);
      return [at(100, 8), at(100, 92)];
    }

    void near(int got, int want) {
      for (final shift in [16, 8, 0]) {
        expect((got >> shift) & 0xFF, closeTo((want >> shift) & 0xFF, 6), reason: '${got.toRadixString(16)} is not ${want.toRadixString(16)}');
      }
    }

    final usual = await ends({'style': 'bezel'}), blue = await ends({'style': 'bezel', 'color': '#5d7382'});
    near(usual[0], 0xFF3A3C40);
    near(usual[1], 0xFF2A2C2F);
    near(blue[0], 0xFF708A9C);
    near(blue[1], 0xFF516572);
    near((await ends({'style': 'frame', 'color': '#5d7382'}))[1], 0xFF495B67);
    expect(await ends({'style': 'recess', 'color': '#5d7382'}), await ends({'style': 'recess'}));
  });

  testWidgets('the host tells the same layout again: nothing is painted again, only after a change', (tester) async {
    final values = GaugeValues();
    Future<List<CustomPainter>> show(String text) async {
      Map<String, dynamic> item(String type, Map<String, dynamic> options) => {'id': type, 'type': type, 'x': 0, 'y': 0, 'w': 200, 'h': 100, 'options': options};
      final layout = GaugeLayout.fromJson({
        'id': 'a',
        'name': 'A',
        'width': 800,
        'height': 600,
        'gauges': [item('panel', {'style': 'bezel'}), item('label', {'text': text}), item('button', {'label': 'A', 'event': 'X'}), item('knob', {'label': 'K', 'outer': {'inc': 'A', 'dec': 'B'}})],
      });
      await tester.pumpWidget(Directionality(textDirection: TextDirection.ltr, child: LayoutView(layout: layout, values: values)));
      return [for (final p in tester.widgetList<CustomPaint>(find.byType(CustomPaint))) if (p.painter case final x? when x is PanelPainter || x is LabelPainter || x is KeyPainter || x is KnobPainter) x];
    }

    final first = await show('ONE'), again = await show('ONE'), changed = await show('TWO');
    expect(first.length, 4);
    expect([for (final (i, p) in again.indexed) p.shouldRepaint(first[i])], everyElement(isFalse));
    expect(changed.any((p) => p is LabelPainter && p.shouldRepaint(again.whereType<LabelPainter>().single)), isTrue);
  });
}
