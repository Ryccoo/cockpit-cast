// CockpitCast client protocol (version 1). Spec: docs/protocol.md.

import 'dart:convert';
import 'dart:typed_data';

const int protocolVersion = 1;
const int defaultPort = 8800;
const String mdnsService = '_cockpitcast._tcp';

/// One frame as received from the host.
class Frame {
  Frame(this.display, this.seq, this.hostTimeMs, this.width, this.height, this.jpeg);
  final String display;
  final int seq;
  final double hostTimeMs;
  final int width;
  final int height;
  final Uint8List jpeg;
}

/// A display the host offers.
class DisplayInfo {
  DisplayInfo({required this.id, required this.name, required this.width, required this.height, required this.live, required this.fps, this.brightness = 1, this.touch = false});

  factory DisplayInfo.fromJson(Map<String, dynamic> j) => DisplayInfo(
        id: j['id'] as String,
        name: (j['name'] as String?) ?? (j['id'] as String).toUpperCase(),
        width: (j['width'] as num?)?.toInt() ?? 0,
        height: (j['height'] as num?)?.toInt() ?? 0,
        live: j['live'] == true,
        fps: (j['fps'] as num?)?.toDouble() ?? 0,
        brightness: ((j['brightness'] as num?)?.toDouble() ?? 1).clamp(0.0, 1.0),
        touch: j['touch'] == true,
      );

  final String id;
  final String name;
  final int width;
  final int height;
  final bool live;
  final double fps;

  /// How bright the cockpit shows this display now (its backlight setting), 0-1: pictures are dimmed by it.
  final double brightness;

  /// It takes a finger (it takes the mouse in the cockpit): touches on its picture go to the host.
  final bool touch;
}

/// Sim and capture state as reported by the host.
class HostStatus {
  const HostStatus(
      {this.simConnected = false,
      this.inFlight = false,
      this.paused = false,
      this.aircraft,
      this.captureConnected = false,
      this.injector,
      this.hookConnected = false,
      this.vfe,
      this.vno,
      this.profile});

  factory HostStatus.fromJson(Map<String, dynamic> j) {
    final sim = (j['sim'] as Map?)?.cast<String, dynamic>() ?? const {};
    final cap = (j['capture'] as Map?)?.cast<String, dynamic>() ?? const {};
    final hook = (j['hook'] as Map?)?.cast<String, dynamic>() ?? const {};
    return HostStatus(
      simConnected: sim['connected'] == true,
      inFlight: sim['inFlight'] == true,
      paused: sim['paused'] == true,
      aircraft: sim['aircraft'] as String?,
      captureConnected: cap['connected'] == true,
      injector: cap['injector'] as String?,
      hookConnected: hook['connected'] == true,
      vfe: ((sim['speeds'] as Map?)?['vfe'] as num?)?.toDouble(),
      vno: ((sim['speeds'] as Map?)?['vno'] as num?)?.toDouble(),
      profile: (sim['speeds'] as Map?)?['profile'] as String?,
    );
  }

  final bool simConnected;
  final bool inFlight;
  final bool paused;
  final String? aircraft;
  final bool captureConnected;

  /// Host's injector state, e.g. stabilizing, connected, failed (see host/src/injector.mjs).
  final String? injector;

  /// The Community hook in the cockpit pages is talking to the host (cockpit loaded, hook installed).
  final bool hookConnected;

  /// Speeds the sim does not provide, from the host's aircraft profile (null: estimate them).
  final double? vfe;
  final double? vno;
  final String? profile;
}

/// Parses a binary "CLF1" frame message. Returns null if it is not one.
Frame? parseFrame(Uint8List b) {
  if (b.length < 21 || b[0] != 0x43 || b[1] != 0x4C || b[2] != 0x46 || b[3] != 0x31) return null;
  final v = ByteData.sublistView(b);
  final seq = v.getUint32(4, Endian.little);
  final hostTimeMs = v.getFloat64(8, Endian.little);
  final width = v.getUint16(16, Endian.little);
  final height = v.getUint16(18, Endian.little);
  final idLen = b[20];
  if (b.length < 21 + idLen) return null;
  final id = ascii.decode(b.sublist(21, 21 + idLen));
  return Frame(id, seq, hostTimeMs, width, height, Uint8List.sublistView(b, 21 + idLen));
}

/// One video frame (H.264 access unit, Annex B) as received from the host. [key]: a keyframe, where a
/// decoder can start.
class VideoFrame {
  VideoFrame(this.display, this.number, this.hostTimeMs, this.width, this.height, this.key, this.data);
  final String display;
  final int number;
  final double hostTimeMs;
  final int width;
  final int height;
  final bool key;
  final Uint8List data;
}

VideoFrame? parseVideo(Uint8List b) {
  if (b.length < 22 || b[0] != 0x43 || b[1] != 0x4C || b[2] != 0x56 || b[3] != 0x31) return null;
  final v = ByteData.sublistView(b);
  final idLen = b[21];
  if (b.length < 22 + idLen) return null;
  return VideoFrame(ascii.decode(b.sublist(22, 22 + idLen)), v.getUint32(4, Endian.little), v.getFloat64(8, Endian.little), v.getUint16(16, Endian.little),
      v.getUint16(18, Endian.little), (b[20] & 1) == 1, Uint8List.sublistView(b, 22 + idLen));
}

/// [info]: what the host lists on its monitor page (device, window, shows, role, version, platform), and which screen
/// this window shows (a page button turns that one).
String helloMessage(String clientName, [Map<String, String?> info = const {}]) => jsonEncode({
      'type': 'hello',
      'client': clientName,
      'protocol': protocolVersion,
      for (final e in info.entries)
        if (e.value != null) e.key: e.value,
    });

/// What this window shows now (e.g. "screen 1: PFD"), for the host's list of apps.
/// [screen]: the id of the screen it shows, null for a layout or displays chosen on this device.
String showsMessage(String shows, String? screen) => jsonEncode({'type': 'shows', 'shows': shows, 'screen': ?screen});

/// [video]: this device plays H.264 video; the host sends that instead of JPEG frames when it can.
String subscribeMessage(String display, int maxFps, {bool video = false}) =>
    jsonEncode({'type': 'subscribe', 'display': display, 'maxFps': maxFps, if (video) 'video': 'h264'});

/// The video decoder lost frames: the host sends a keyframe and nothing before it.
String keyframeMessage(String display) => jsonEncode({'type': 'keyframe', 'display': display});

String unsubscribeMessage(String display) => jsonEncode({'type': 'unsubscribe', 'display': display});

/// A layout button was pressed: the host passes the cockpit event on, if control is on and this device
/// is allowed (it answers with "pressRefused" otherwise).
String pressMessage(List<String> events) => jsonEncode({'type': 'press', if (events.length == 1) 'event': events.single else 'events': events});

/// A control on a component is held down; [up] is what lets go of it. The host lets go itself when this device
/// is gone or may not press any more.
String holdMessage(String id, List<String> down, List<String> up) => jsonEncode({'type': 'hold', 'id': id, 'down': down, 'up': up});
String releaseMessage(String id) => jsonEncode({'type': 'release', 'id': id});

/// A finger on a display that takes touches. kind: down, move, up or cancel; x and y: 0-1 within the display.
String pointerMessage(String display, String kind, double x, double y) => jsonEncode({'type': 'pointer', 'display': display, 'kind': kind, 'x': x, 'y': y});

/// Two fingers there, moved apart (steps > 0: zoom in) or together, like a mouse wheel at that place.
String zoomMessage(String display, int steps, double x, double y) => jsonEncode({'type': 'zoom', 'display': display, 'steps': steps, 'x': x, 'y': y});

// ---- gauge layouts and screens ----

/// [vars]: formulas of sim values that components on screen show; the host sends them after the gauges' values.
String subscribeDataMessage(int maxHz, [List<String> vars = const []]) => jsonEncode({'type': 'subscribeData', 'maxHz': maxHz, if (vars.isNotEmpty) 'vars': vars});
String unsubscribeDataMessage() => jsonEncode({'type': 'unsubscribeData'});
String saveLayoutMessage(GaugeLayout l) => jsonEncode({'type': 'saveLayout', 'layout': l.toJson()});
String deleteLayoutMessage(String id) => jsonEncode({'type': 'deleteLayout', 'id': id});

class LayoutGauge {
  LayoutGauge({required this.id, required this.type, required this.x, required this.y, required this.w, required this.h, Map<String, dynamic>? options})
      : options = options ?? {};

  factory LayoutGauge.fromJson(Map<String, dynamic> j) => LayoutGauge(
        id: j['id'] as String? ?? '',
        type: j['type'] as String? ?? '',
        x: (j['x'] as num?)?.toDouble() ?? 0,
        y: (j['y'] as num?)?.toDouble() ?? 0,
        w: (j['w'] as num?)?.toDouble() ?? 100,
        h: (j['h'] as num?)?.toDouble() ?? 100,
        options: (j['options'] as Map?)?.cast<String, dynamic>(),
      );

  String id;
  String type;
  double x, y, w, h;
  Map<String, dynamic> options;

  Map<String, dynamic> toJson() => {'id': id, 'type': type, 'x': x, 'y': y, 'w': w, 'h': h, 'options': options};
}

class GaugeLayout {
  GaugeLayout({required this.id, required this.name, required this.width, required this.height, required this.gauges});

  factory GaugeLayout.fromJson(Map<String, dynamic> j) => GaugeLayout(
        id: j['id'] as String? ?? '',
        name: j['name'] as String? ?? '',
        width: (j['width'] as num?)?.toDouble() ?? 1200,
        height: (j['height'] as num?)?.toDouble() ?? 800,
        gauges: [for (final g in (j['gauges'] as List? ?? const [])) LayoutGauge.fromJson((g as Map).cast<String, dynamic>())],
      );

  String id;
  String name;
  double width, height;
  List<LayoutGauge> gauges;

  Map<String, dynamic> toJson() => {'id': id, 'name': name, 'width': width, 'height': height, 'gauges': [for (final g in gauges) g.toJson()]};
}

/// What the host wants a screen to show: a glass display, a gauge layout, or nothing yet.
class ScreenInfo {
  ScreenInfo({required this.id, required this.name, required this.mode, required this.kind, this.target});

  factory ScreenInfo.fromJson(Map<String, dynamic> j) {
    final show = (j['show'] as Map?)?.cast<String, dynamic>() ?? const {};
    return ScreenInfo(
      id: '${j['id']}',
      name: j['name'] as String? ?? '',
      mode: j['mode'] as String? ?? 'waiting',
      kind: show['kind'] as String? ?? 'waiting',
      target: show['id'] as String?,
    );
  }

  final String id;
  final String name;
  final String mode; // glass, steam, waiting
  final String kind; // display, layout, waiting
  final String? target;
}
