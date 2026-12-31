// Latest gauge data from the host, smoothed for drawing at the screen's frame rate.
//
// Samples arrive at up to 30-60 Hz, unevenly. Drawing uses a point slightly in the past (one sample
// interval) and interpolates between the two samples around it, so needles move smoothly instead of
// stepping. Angles (headings, bearings) interpolate the short way round.
//
// Redrawing only what changed: while a gauge paints, the values it reads are recorded ([startReads]),
// so it can later tell whether any of them moved ([GaugePainter.stale]) and skip redrawing if not.

import 'dart:math' as math;

import 'package:flutter/foundation.dart' show mapEquals;

import 'package:material_ui/material_ui.dart';

class GaugeValues extends ChangeNotifier {
  static const _angular = {'hdg', 'hdgBug', 'nav1Obs', 'nav2Obs', 'gpsObs', 'adfRadial', 'adfCard'};

  /// [clock]: the time in milliseconds, for tests.
  GaugeValues({int Function()? clock}) : _now = clock ?? _stopwatch();

  static int Function() _stopwatch() {
    final watch = Stopwatch()..start();
    return () => watch.elapsedMilliseconds;
  }

  final int Function() _now;
  Map<String, int> _index = const {};
  List<double>? _prev;
  List<double>? _cur;
  int _prevAt = 0;
  int _curAt = 0;

  /// Values that are not in the data stream (e.g. Vfe/Vno from the host's aircraft profile).
  Map<String, double> _refs = const {};

  /// Bumps when the variable list or the refs change: every gauge redraws then.
  int get generation => _generation;
  int _generation = 0;

  /// Values read since [startReads], or null when not recording: what was returned, and what it is while nobody told it.
  Map<String, ({double value, double untold})>? _reads;

  /// Record every value read from now into [into], until [stopReads] (a gauge's paint).
  void startReads(Map<String, ({double value, double untold})> into) => _reads = into;
  void stopReads() => _reads = null;

  void setRefs(Map<String, double> refs) {
    if (mapEquals(refs, _refs)) return; // sent with every status; only a change counts
    _refs = refs;
    _generation++;
    notifyListeners();
  }

  /// True if the host sends [key] in its data stream.
  bool knows(String key) => _index.containsKey(key);

  /// True if [key] is known (in the stream or in the refs) and non-zero.
  bool has(String key) => (_index.containsKey(key) && _cur != null && get(key) != 0) || (_refs[key] ?? 0) != 0;

  /// Order of values in each sample (from the host's `dataVars`). Values known already are kept until the next
  /// sample: another list (a layout with a component is shown) is no reason to blank the gauges.
  void setVars(List<String> vars) {
    final was = _index;
    List<double>? moved(List<double>? sample) {
      if (sample == null) return null;
      return [for (final key in vars) switch (was[key]) { final i? when i < sample.length => sample[i], _ => double.nan }];
    }

    _index = {for (var i = 0; i < vars.length; i++) vars[i]: i};
    _prev = moved(_prev);
    _cur = moved(_cur);
    _generation++;
    notifyListeners();
  }

  void push(List<double> values) {
    _prev = _cur;
    _prevAt = _curAt;
    _cur = values;
    _curAt = _now();
    notifyListeners();
  }

  /// The host was asked for values again, after a time without: they are on their way.
  void asked() => _askedAt = _now();
  int _askedAt = -1000;

  /// True when data arrived in the last 2 s (or will in a moment).
  bool get live => _cur != null && (_now() - _curAt < 2000 || _now() - _askedAt < 1000);

  double get(String key, [double fallback = 0]) {
    final v = peek(key, fallback);
    _reads?[key] = (value: v, untold: fallback);
    return v;
  }

  /// [get] without recording the read (for checking whether a drawn value has changed).
  double peek(String key, [double fallback = 0]) {
    final (from: a, to: b, share: f) = between(key, fallback);
    if (_angular.contains(key)) {
      var d = (b - a) % 360;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      return (a + d * f) % 360;
    }
    return a + (b - a) * f;
  }

  /// The last value the host told, not one on the way to it: for what is in one state or another.
  double raw(String key, [double fallback = 0]) => between(key, fallback).to;

  /// Values the sim does not know (the host's `dataErrors`).
  Set<String> unknown = {};

  /// Like [raw]; null when nobody knows it.
  double? told(String key) => unknown.contains(key) ? null : _at(_cur, key);

  /// The two samples that drawing is between now, and how far (0-1) it is from the first to the second.
  ({double from, double to, double share}) between(String key, [double fallback = 0]) {
    final to = _at(_cur, key);
    if (to == null) {
      final v = _refs[key] ?? fallback;
      return (from: v, to: v, share: 1);
    }
    final span = (_curAt - _prevAt).clamp(1, 250);
    final renderAt = _now() - span;
    return (from: _at(_prev, key) ?? to, to: to, share: ((renderAt - _prevAt) / span).clamp(0.0, 1.0));
  }

  /// The value in this sample; null when it is not in it (NaN: asked for, and not told yet).
  double? _at(List<double>? sample, String key) {
    final i = _index[key];
    if (i == null || sample == null || i >= sample.length || sample[i].isNaN) return null;
    return sample[i];
  }

  bool flag(String key) => get(key) > 0.5;

  static double clampD(double v, double lo, double hi) => math.max(lo, math.min(hi, v));
}
