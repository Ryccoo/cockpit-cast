// Components (components.dart): the sums, the same as the browser's (host/test/component-cases.json), and the
// drawing: every ready-made component (host/test/component-drawn.json), and drawn again only when needed.
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:cockpitcast/components.dart';
import 'package:cockpitcast/gauges/gauge_base.dart';
import 'package:cockpitcast/gauges/gauge_values.dart';
import 'package:cockpitcast/layout_view.dart';
import 'package:cockpitcast/protocol.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> readJson(String name) => (jsonDecode(File('../host/test/$name').readAsStringSync()) as Map).cast<String, dynamic>();
List<Map> cases(Object? list) => (list as List).cast<Map>();
double number(Object? v) => (v as num).toDouble();

GaugeValues told(Map<String, double> values, {int Function()? clock}) => GaugeValues(clock: clock)
  ..setVars(values.keys.toList())
  ..push(values.values.toList());

LivePainter painter(List<Map<String, dynamic>> parts, {Map<String, double> values = const {}, GaugeValues? from, ComponentPictures? pictures}) =>
    componentPainter({'def': {'width': 100, 'height': 100, 'parts': parts, 'areas': const []}}, from ?? told(values), pictures, ChangeNotifier());

/// The colour at each place (in a picture of 100x100), as #rrggbbaa.
Future<List<String>> colors(LivePainter p, List<(int, int)> places) async {
  final rec = ui.PictureRecorder();
  p.paint(ui.Canvas(rec), const ui.Size(100, 100));
  final img = await rec.endRecording().toImage(100, 100);
  final data = (await img.toByteData(format: ui.ImageByteFormat.rawStraightRgba))!;
  return [for (final (x, y) in places) '#${data.getUint32((y * 100 + x) * 4).toRadixString(16).padLeft(8, '0')}'];
}

void draw(LivePainter p) {
  final rec = ui.PictureRecorder();
  p.paint(ui.Canvas(rec), const ui.Size(100, 100));
  rec.endRecording().dispose();
}

Map<String, dynamic> rect(double x, double y, double w, double h, String fill, [Map<String, dynamic> more = const {}]) => {'type': 'rect', 'x': x, 'y': y, 'w': w, 'h': h, 'fill': fill, ...more};
Map<String, dynamic> bind(String prop, String v, [Object? map]) => {'bind': {prop: {'v': v, 'map': ?map}}};
const red = '#ff0000', green = '#00ff00', blue = '#0000ff', none = '#00000000';

void main() {
  group('the same sums as the browser', () {
    final all = readJson('component-cases.json');
    test('a value through a table', () {
      for (final c in cases(all['map'])) {
        final out = mapValue(c['map'], number(c['v']), step: c['step'] == true);
        expect(out, c['out'] is num ? closeTo(number(c['out']), 1e-9) : c['out'], reason: '$c');
      }
    });
    test('a number as text', () {
      for (final c in cases(all['format'])) {
        expect(format(number(c['v']), c['o'] as Map), c['out'], reason: '$c');
      }
    });
    test('the position a tap asks for', () {
      for (final c in cases(all['choose'])) {
        final [x, y] = c['at'] as List;
        expect(choose(c['area'] as Map, c['now'] as int, number(x), number(y)), c['out'], reason: '$c');
      }
    });
    test('the position a control is in', () {
      for (final c in cases(all['position'])) {
        expect(positionOf({'positions': [for (final v in c['values'] as List) {'value': v}]}, number(c['v'])), c['out'], reason: '$c');
      }
    });
    test('a slider', () {
      for (final c in cases(all['touched'])) {
        final [w, h] = c['size'] as List;
        final r = touched({'width': w, 'height': h}, c['area'] as Map);
        expect([r.left, r.top, r.width, r.height], c['out'], reason: '$c');
      }
      for (final c in cases(all['slide'])) {
        final [dx, dy] = c['by'] as List;
        expect(slide(c['area'] as Map, number(c['value']), number(dx), number(dy)), c['out'], reason: '$c');
      }
    });
    test('an event with a number in it', () {
      for (final c in cases(all['event'])) {
        expect(eventWith(c['event'] as String, number(c['v'])), c['out'], reason: '$c');
      }
      expect(eventWith('K:X:{}', -2.5), 'K:X:-2', reason: 'halves go up, as in the browser');
      expect(eventWith('B:X:{}', -0.0000001), 'B:X:0');
    });
  });

  test('the words of a text part, also with names that hold signs of a pattern', () {
    expect(textWith({'text': '{} GAL {}', 'decimals': 1}, 8.44), '8.4 GAL {}');
    expect(textWith({'text': ''}, 8.44), '8');
    expect(textWith({'text': 'A {}', 'names': [[1, r'$& $$ $1']]}, 1), r'A $& $$ $1');
  });

  test('a value on its way: the short way round, and a jump is no way', () {
    expect(glide(0, 10, 0.25), 2.5);
    expect(glide(359, 1, 0.5, around: 360) % 360, closeTo(0, 1e-9));
    expect(glide(1, 359, 0.5, around: 360) % 360, closeTo(0, 1e-9));
    expect(glide(0, 180, 0.1, jump: 90), 180);
    expect(glide(0, 80, 0.5, jump: 90), 40);
  });

  test('the formulas of a layout: each once, of its components only', () {
    final def = {
      'parts': [
        {'type': 'text', 'value': 'A'},
        {'type': 'rect', 'bind': {'rotate': {'v': 'B'}, 'fill': {'v': 'A'}, 'x': {'map': []}}},
      ],
      'areas': [{'type': 'choose', 'value': 'C'}, {'type': 'press'}],
    };
    LayoutGauge item(String type, Object? def) => LayoutGauge(id: 'i', type: type, x: 0, y: 0, w: 1, h: 1, options: {'def': def});
    final layout = GaugeLayout(id: 'l', name: 'l', width: 1, height: 1, gauges: [item('component', def), item('component', def), item('component', null), item('asi', {'parts': [{'value': 'D'}]})]);
    expect(layoutFormulas(layout), {'A', 'B', 'C'});
  });

  group('values', () {
    test('another list of values keeps the ones known, also in another order', () {
      final v = told({'ias': 90, 'A': 1});
      v.setVars(['A', 'B', 'ias']);
      expect([v.told('ias'), v.told('A'), v.told('B')], [90, 1, null]);
      expect(v.live, isTrue);
      v.push([2, 3, 95]);
      expect([v.raw('ias'), v.raw('A'), v.raw('B')], [95, 2, 3]);
      v.setVars(['B']);
      expect([v.raw('ias'), v.raw('B')], [0, 3]);
    });
    test('raw is the last one told, while the drawn one is still on its way', () {
      var now = 0;
      final v = told({'A': 0}, clock: () => now);
      now = 100;
      v.push([1]);
      now = 125;
      expect((v.raw('A'), v.peek('A')), (1, 0.25));
      now = 200;
      expect(v.peek('A'), 1);
    });
  });

  group('drawing', () {
    final drawn = readJson('component-drawn.json');
    test('every ready-made component, with and without values, in several sizes', () {
      expect(drawn, isNotEmpty);
      for (final MapEntry(key: id, value: def) in drawn.entries) {
        final needed = formulas(def as Map);
        for (final values in [GaugeValues(), for (final v in [0.0, 1.0, -7.3, 356.0, 1e9]) told({for (final f in needed) f: v})]) {
          for (final size in const [ui.Size(300, 200), ui.Size(20, 200), ui.Size(0.5, 0.5), ui.Size.zero]) {
            final p = componentPainter({'def': def}, values, null, ChangeNotifier());
            p.paint(ui.Canvas(ui.PictureRecorder()), size);
            expect(p.stale, isFalse, reason: '$id at $size');
            p.dispose();
          }
        }
      }
    });

    test('parts lie in their order, whether they are drawn once or each time', () async {
      final p = painter([
        rect(0, 0, 100, 100, red),
        rect(20, 20, 60, 60, green, bind('opacity', 'A')),
        rect(40, 40, 60, 20, blue),
      ], values: {'A': 1});
      const places = [(5, 5), (30, 30), (50, 50), (95, 50)];
      expect(await colors(p, places), ['#ff0000ff', '#00ff00ff', '#0000ffff', '#0000ffff']);
      expect(await colors(p, places), ['#ff0000ff', '#00ff00ff', '#0000ffff', '#0000ffff'], reason: 'from the kept images');
    });

    test('show, opacity, reveal and colours follow their values', () async {
      final p = painter([
        rect(0, 0, 20, 100, red, bind('show', 'zero')),
        rect(20, 0, 20, 100, red, bind('show', 'one')),
        rect(40, 0, 20, 100, red, {...bind('reveal', 'half'), 'revealFrom': 'top'}),
        rect(60, 0, 20, 100, red, bind('fill', 'one', [[0, green], [1, blue]])),
        rect(80, 0, 20, 100, red, bind('fill', 'one', [[0, green], [1, 'none']])),
      ], values: {'zero': 0, 'one': 1, 'half': 0.5});
      expect(await colors(p, [(10, 50), (30, 50), (50, 20), (50, 80), (70, 50), (90, 50)]), [none, '#ff0000ff', '#ff0000ff', none, '#0000ffff', none]);
    });

    test('a part turns around its pivot, clockwise', () async {
      final p = painter([rect(45, 10, 10, 40, red, {'pivot': [50, 50], ...bind('rotate', 'A')})], values: {'A': 90});
      expect(await colors(p, [(50, 20), (80, 50), (20, 50)]), [none, '#ff0000ff', none]);
    });

    test('a shadow falls down on the screen, also from a part that is turned', () async {
      for (final turn in [0, 90, 180]) {
        final [above, below, left, right] = await colors(painter([rect(35, 35, 30, 30, red, {'shadow': 20, 'rotate': turn})]), [(50, 30), (50, 69), (30, 50), (69, 50)]);
        int alpha(String c) => int.parse(c.substring(7), radix: 16);
        expect(alpha(below), greaterThan(alpha(above) + 40), reason: 'turned by $turn');
        expect(alpha(left), closeTo(alpha(right), 3), reason: 'turned by $turn');
      }
    });

    test('words that glow, however many other words were drawn before', () {
      // Laid out words are kept until there are 512; the line and its glow are two of them.
      for (var i = 0; i < 1100; i++) {
        draw(painter([
          {'type': 'text', 'x': 0, 'y': 0, 'w': 100, 'h': 50, 'text': 'N$i', if (i % 300 != 0) 'glow': 4},
        ]));
      }
    });

    test('nothing is drawn beside its own box', () async {
      final p = componentPainter({'def': {'width': 100, 'height': 100, 'parts': [rect(-500, -500, 1000, 1000, red)]}}, GaugeValues(), null, ChangeNotifier());
      final rec = ui.PictureRecorder();
      p.paint(ui.Canvas(rec), const ui.Size(50, 50));
      final data = (await (await rec.endRecording().toImage(100, 100)).toByteData())!;
      expect(data.getUint8((20 * 100 + 20) * 4 + 3), 255);
      expect(data.getUint8((20 * 100 + 70) * 4 + 3), 0);
    });

    test('what a newer host may send is no error: unknown types, missing and odd values', () async {
      final p = painter([
        {'type': 'hologram', 'x': 0, 'y': 0, 'w': 50, 'h': 50, 'fill': red},
        {'type': 'rect', 'fill': 'blue', 'shade': 'velvet', 'bevel': 'x', 'bind': 7},
        {'type': 'path'},
        {'type': 'text'},
        {'type': 'image', 'x': 0, 'y': 0, 'w': 10, 'h': 10},
        {'type': 'scale', 'w': 50, 'h': 50, 'major': 0, 'minor': 1e-9},
        {'type': 'tape', 'w': 50, 'h': 50, 'value': 'A', 'major': 0, 'minor': 5},
        {'type': 'arc'},
        {},
      ], values: {'A': 1e18});
      expect(await colors(p, [(10, 10), (80, 80)]), ['#ff0000ff', none]);
    });

    test('a tape far beyond any scale draws nothing, and ends', () async {
      Map<String, dynamic> tape(String v) => {'type': 'tape', 'x': 0, 'y': 0, 'w': 100, 'h': 40, 'value': v, 'major': 10, 'minor': 5, 'line': 10, 'labels': 'none'};
      final values = {'near': 50.0, 'far': 1e17, 'below': -6e9, 'odd': double.infinity};
      expect(await colors(painter([tape('near')], values: values), [(50, 2)]), ['#ffffffff']);
      for (final v in ['far', 'below', 'odd']) {
        expect(await colors(painter([tape(v)], values: values), [(50, 2), (50, 25)]), [none, none], reason: v);
      }
    });

    test('a component the host does not have: a note, drawn once', () {
      final p = componentPainter({'component': 'lost', 'def': null}, GaugeValues(), null, ChangeNotifier());
      expect(p.stale, isTrue);
      draw(p);
      expect(p.stale, isFalse);
      p.paint(ui.Canvas(ui.PictureRecorder()), ui.Size.zero);
    });
  });

  group('no data', () {
    var now = 0;
    final follows = rect(0, 0, 100, 100, red, bind('opacity', 'A'));
    setUp(() => now = 0);

    test('for 2 s: a dark veil over all of it and a note; gone with the next data', () async {
      final v = told({'A': 1}, clock: () => now);
      final p = painter([follows], from: v);
      const corners = [(1, 1), (98, 98)];
      expect(await colors(p, corners), ['#ff0000ff', '#ff0000ff']);
      now = 1999;
      expect(p.stale, isFalse);
      now = 2000;
      expect(p.stale, isTrue, reason: 'without new data');
      final veiled = await colors(p, [...corners, for (var x = 20; x < 80; x++) (x, 50)]);
      expect(veiled.take(2), ['#8c0000ff', '#8c0000ff']);
      expect(veiled.skip(2), contains('#ff8a80ff'), reason: 'the words');
      expect(p.stale, isFalse);
      v.push([1]);
      expect(p.stale, isTrue);
      expect(await colors(p, corners), ['#ff0000ff', '#ff0000ff']);
    });

    test('before the first data too, and also when only a touch area follows a value', () async {
      final p = componentPainter({'def': {'width': 50, 'height': 100, 'parts': [rect(0, 0, 50, 100, red)], 'areas': [{'type': 'choose', 'value': 'A'}]}}, GaugeValues(), null, ChangeNotifier());
      expect(await colors(p, [(26, 5), (10, 5)]), ['#8c0000ff', none], reason: 'the bars beside it stay as they are');
    });

    test('not on a component that follows no value', () async {
      final p = painter([rect(0, 0, 100, 100, red)], from: GaugeValues());
      expect(await colors(p, [(1, 1), (50, 50)]), ['#ff0000ff', '#ff0000ff']);
    });

    testWidgets('in a layout it comes by itself when the host is lost', (tester) async {
      final v = told({'A': 1}, clock: () => now);
      final layout = GaugeLayout(id: 'l', name: 'l', width: 100, height: 100, gauges: [LayoutGauge(id: 'c', type: 'component', x: 0, y: 0, w: 100, h: 100, options: {'def': {'width': 100, 'height': 100, 'parts': [follows], 'areas': const []}})]);
      await tester.pumpWidget(MaterialApp(home: LayoutView(layout: layout, values: v)));
      final p = tester.widgetList<CustomPaint>(find.byType(CustomPaint)).map((w) => w.painter).whereType<ComponentPainter>().single;
      await tester.pump(const Duration(milliseconds: 600));
      now = 2500;
      expect(p.stale, isTrue);
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump();
      expect(p.stale, isFalse, reason: 'drawn again, with the note');
      await tester.pumpWidget(const SizedBox());
    });
  });

  group('drawn again only when it looks different', () {
    test('its own value, not another one; not while a word or a colour stays the same', () {
      final v = told({'A': 1, 'B': 1});
      void tell(double a, double b) => v
        ..push([a, b])
        ..push([a, b]);
      final p = painter([
        {'type': 'text', 'x': 0, 'y': 0, 'w': 50, 'h': 20, 'value': 'A'},
        rect(0, 0, 10, 10, red, bind('fill', 'A', [[0, red], [5, green]])),
      ], from: v);
      expect(p.stale, isTrue);
      draw(p);
      expect(p.stale, isFalse);
      tell(1, 9);
      expect(p.stale, isFalse);
      tell(1.2, 9);
      expect(p.stale, isFalse, reason: 'still 1');
      tell(2, 9);
      expect(p.stale, isTrue);
      draw(p);
      expect(p.stale, isFalse);
    });

    test('a part that does not show yet comes back', () {
      final v = told({'A': 0});
      final p = painter([rect(0, 0, 10, 10, red, bind('show', 'A'))], from: v);
      draw(p);
      v.push([1]);
      expect(p.stale, isTrue);
    });
  });

  testWidgets('in a layout: drawn again when its value changes, and a missing picture is asked for again', (tester) async {
    var asked = 0;
    final pictures = ComponentPictures((name) async {
      asked++;
      throw const HttpException('status 404');
    });
    final v = told({'A': 0});
    final def = {
      'width': 100, 'height': 100, 'areas': const [], //
      'parts': [rect(0, 0, 10, 10, red, bind('fill', 'A', [[0, red], [1, green]])), {'type': 'image', 'asset': 'a.png', 'x': 0, 'y': 0, 'w': 9, 'h': 9}],
    };
    final layout = GaugeLayout(id: 'l', name: 'l', width: 100, height: 100, gauges: [LayoutGauge(id: 'c', type: 'component', x: 0, y: 0, w: 100, h: 100, options: {'def': def})]);
    await tester.pumpWidget(MaterialApp(home: LayoutView(layout: layout, values: v, pictures: pictures)));
    final p = tester.widgetList<CustomPaint>(find.byType(CustomPaint)).map((w) => w.painter).whereType<ComponentPainter>().single;
    expect((p.stale, asked), (false, 1));
    v.push([1]);
    expect(p.stale, isTrue);
    await tester.pump();
    await tester.pump();
    expect(p.stale, isFalse);
    await tester.pump(const Duration(seconds: 5));
    await tester.pump();
    expect(asked, 2);
    await tester.pumpWidget(const SizedBox());
    pictures.dispose();
  });

  group('pictures', () {
    Future<Uint8List> png() async {
      final rec = ui.PictureRecorder();
      ui.Canvas(rec).drawColor(const ui.Color(0xFF00FF00), ui.BlendMode.src);
      final data = await (await rec.endRecording().toImage(4, 2)).toByteData(format: ui.ImageByteFormat.png);
      return data!.buffer.asUint8List();
    }

    test('fetched once; what shows it is drawn again when it is there, in its own shape', () async {
      final data = await png();
      final asked = <String>[];
      final pictures = ComponentPictures((name) async {
        asked.add(name);
        return data;
      });
      Map<String, dynamic> image(double y, [Map<String, dynamic> more = const {}]) => {'type': 'image', 'asset': 'a.png', 'x': 0, 'y': y, 'w': 40, 'h': 40, ...more};
      // One of them in the kept image under a part that moves.
      final p = painter([image(0), image(50, {'fit': 'fill'}), rect(90, 90, 5, 5, red, bind('x', 'A'))], values: {'A': 0}, pictures: pictures);
      final here = Future<void>(() async {
        while (pictures.get('a.png') == null) {
          await Future<void>.delayed(const Duration(milliseconds: 5));
        }
      });
      expect(await colors(p, [(20, 20)]), [none]);
      await here;
      expect(asked, ['a.png']);
      expect(p.stale, isTrue);
      expect(await colors(p, [(20, 20), (20, 5), (20, 55)]), ['#00ff00ff', none, '#00ff00ff']);
      expect(p.stale, isFalse);
      pictures.dispose();
    });

    testWidgets('asked for again 5 s after a failure, and not after it is closed', (tester) async {
      var asked = 0, told = 0;
      final pictures = ComponentPictures((name) async {
        asked++;
        throw const HttpException('status 404');
      })..addListener(() => told++);
      expect(pictures.get(''), isNull);
      expect(pictures.get('a.png'), isNull);
      await tester.pump(const Duration(seconds: 4));
      expect(pictures.get('a.png'), isNull);
      expect((asked, told), (1, 0));
      await tester.pump(const Duration(seconds: 1));
      expect(told, 1, reason: 'what shows it asks again');
      pictures.get('a.png');
      await tester.pump();
      expect(asked, 2);
      pictures.dispose();
      expect(pictures.get('a.png'), isNull);
      await tester.pump(const Duration(seconds: 6));
      expect(asked, 2);
    });
  });
}
