// Connection to one CockpitCast host: WebSocket, subscriptions, frame decoding, reconnect.

import 'dart:async';
import 'dart:convert';
import 'dart:io' show HttpClient, HttpException, HttpStatus, ProcessInfo;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart' show consolidateHttpClientResponseBytes, listEquals, setEquals, visibleForTesting;
import 'package:material_ui/material_ui.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'components.dart';
import 'gauges/gauge_values.dart';
import 'log.dart';
import 'protocol.dart';
import 'updater.dart';
import 'video.dart';

enum LinkState { connecting, connected, disconnected }

/// Latest picture of one display. JPEG frames: decodes only the newest frame; if frames arrive faster
/// than they decode, the ones in between are dropped (never queued). Video (when the host sends it):
/// every frame goes to the hardware decoder, which draws into texture [textureId].
class DisplayFeed extends ChangeNotifier {
  DisplayFeed(this.id);
  final String id;

  ui.Image? image;
  int width = 0;
  int height = 0;
  DateTime? lastFrameAt;
  double fps = 0;

  /// How bright the cockpit shows this display (0-1, from the host): the picture is dimmed by it.
  double brightness = 1;

  void setBrightness(double b) {
    if (b == brightness) return;
    brightness = b;
    notifyListeners();
  }

  Frame? _pending;
  bool _decoding = false;
  bool _disposed = false;
  int _framesInWindow = 0;
  DateTime _windowStart = DateTime.now();

  // For the log, since the last [takeStats].
  int _received = 0, _shown = 0, _dropped = 0, _bad = 0;

  /// "pfd: 1800 received, 1795 shown, 5 skipped, 0 bad, 1024x768", and starts counting again.
  String takeStats() {
    final s = '$id: $_received received, $_shown shown, $_dropped skipped, $_bad bad${width > 0 ? ', ${width}x$height' : ''}';
    _received = _shown = _dropped = _bad = 0;
    return s;
  }

  // ---- video ----

  /// The texture the video decoder draws into, while the host sends video.
  int? textureId;

  /// Video frames are being drawn (else [image] shows, from JPEG frames).
  bool showingVideo = false;

  /// Set by the connection: ask the host for a keyframe; stop asking for video (it cannot be played).
  void Function(String id)? onNeedKey;
  void Function(String id)? onVideoFailed;

  VideoDecoder? _video;
  bool _creatingVideo = false;
  int _videoGen = 0; // a decoder created for an older generation (video stopped since) is released
  final List<VideoFrame> _early = []; // arrived while the decoder was being created

  void pushVideo(VideoFrame f) {
    _received++;
    if (_disposed) return;
    final v = _video;
    if (v != null) {
      v.decode(f.data, key: f.key, width: f.width, height: f.height);
      return;
    }
    if (!f.key && _early.isEmpty) return; // a decoder starts at a keyframe
    _early.add(f);
    if (_creatingVideo) return;
    _creatingVideo = true;
    final gen = _videoGen;
    VideoDecoder.create().then((d) {
      if (gen != _videoGen) {
        d?.release(); // video stopped while it was being created
        return;
      }
      _creatingVideo = false;
      if (d == null) {
        _early.clear();
        onVideoFailed?.call(id);
        return;
      }
      if (_disposed) {
        d.release();
        return;
      }
      AppLog.info('video', '$id: playing video from the host');
      _video = d;
      textureId = d.textureId;
      d.onFrames = (count, w, h) {
        if (_video != d) return;
        width = w;
        height = h;
        _shown += count;
        _countFrames(count);
        if (!showingVideo) {
          showingVideo = true;
          image?.dispose();
          image = null;
        }
        notifyListeners();
      };
      d.onNeedKey = () => onNeedKey?.call(id);
      d.onError = (m) {
        AppLog.warn('video', '$id: the video cannot be played ($m); using JPEG frames');
        _stopVideo();
        onVideoFailed?.call(id);
        notifyListeners();
      };
      for (final e in _early) {
        d.decode(e.data, key: e.key, width: e.width, height: e.height);
      }
      _early.clear();
    });
  }

  void _stopVideo() {
    _videoGen++;
    _creatingVideo = false;
    _video?.release();
    _video = null;
    textureId = null;
    showingVideo = false;
    _early.clear();
  }

  /// The display is no longer shown: free its video decoder (devices have only a few).
  void stopVideo() {
    if (_video == null && !_creatingVideo) return;
    _stopVideo();
    notifyListeners();
  }

  void push(Frame f) {
    _received++;
    // JPEG frames while video plays: the host went back to them (its encoder stopped).
    if (_video != null || _creatingVideo) {
      AppLog.info('video', '$id: the host sends JPEG frames again');
      _stopVideo();
    }
    if (_pending != null) _dropped++;
    _pending = f;
    if (!_decoding) _decodeLatest();
  }

  Future<void> _decodeLatest() async {
    _decoding = true;
    while (_pending != null && !_disposed) {
      final f = _pending!;
      _pending = null;
      try {
        final codec = await ui.instantiateImageCodec(f.jpeg);
        final frame = await codec.getNextFrame();
        codec.dispose();
        if (_disposed) {
          frame.image.dispose();
          break;
        }
        if (_video != null || _creatingVideo) {
          frame.image.dispose(); // an older frame; video plays now
          continue;
        }
        image?.dispose();
        image = frame.image;
        width = f.width;
        height = f.height;
        _countFrame();
        _shown++;
        notifyListeners();
      } catch (e) {
        // A corrupt frame is skipped; the next one replaces it.
        if (++_bad <= 3) AppLog.warn('frames', '$id: a frame could not be decoded: $e');
      }
    }
    _decoding = false;
  }

  void _countFrame() => _countFrames(1);

  void _countFrames(int n) {
    final now = DateTime.now();
    lastFrameAt = now;
    _wasStale = false;
    _framesInWindow += n;
    final ms = now.difference(_windowStart).inMilliseconds;
    if (ms >= 1000) {
      fps = _framesInWindow * 1000 / ms;
      _framesInWindow = 0;
      _windowStart = now;
    }
  }

  /// True when no frame has arrived for 2 s (same rule the host uses for "live").
  bool get stale => lastFrameAt == null || DateTime.now().difference(lastFrameAt!).inMilliseconds > 2000;
  bool _wasStale = true;

  /// Its pictures are asked for again: a new one gets the time to come, before the one from then counts as old.
  void asked() {
    if (lastFrameAt == null) return;
    lastFrameAt = DateTime.now();
    _wasStale = false;
  }

  /// Who shows it says that nothing comes any more. (Looked at twice a second: no frame tells it.)
  void checkStale() {
    if (stale == _wasStale) return;
    _wasStale = stale;
    if (stale) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _stopVideo();
    image?.dispose();
    image = null;
    super.dispose();
  }
}

class HostConnection extends ChangeNotifier {
  HostConnection({required this.host, required this.port, required this.clientName, this.maxFps = 30, this.info = const {}});

  final String host;
  final int port;
  final String clientName;
  int maxFps;

  /// Sent with hello: device, window, role ('display' or 'settings'), version, platform.
  final Map<String, String?> info;

  /// Paused from the host's monitor page: the host sends nothing until resumed.
  bool paused = false;

  /// Identify from the host's monitor page: show this app's name on screen until then.
  DateTime? identifyUntil;

  /// Layout buttons: would a press reach the cockpit? (Control switched on at the host, and this device
  /// allowed there.) Buttons are greyed out when not.
  bool canPress = false;

  /// Why the host refused the last press (shown briefly), and until when.
  String? pressRefused;
  DateTime? pressRefusedUntil;

  String? _shows;
  String? _screen;

  LinkState state = LinkState.disconnected;
  String? hostName;
  String? lastError;
  List<DisplayInfo> displays = const [];
  HostStatus status = const HostStatus();
  List<GaugeLayout> layouts = const [];
  List<ScreenInfo> screens = const [];

  /// Gauge data (smoothed); filled while [wantData] is on.
  final GaugeValues gaugeValues = GaugeValues();
  int _wantHz = 0; // values a second asked for
  List<String> _formulas = const []; // the ones asked for with it, for components
  int dataHz = 60;

  /// Pictures in components, from the host.
  late final ComponentPictures pictures = ComponentPictures(_fetchPicture);

  /// Counts lost connections: what a finger holds on a component ends with the connection.
  int get drops => _drops;
  int _drops = 0;

  /// The host is asked this often whether it is still there. Without that, a network that went away without a word (Wi-Fi,
  /// a sleeping PC) leaves an old picture for ever: this side sends nothing that could fail.
  @visibleForTesting
  static Duration pingEvery = const Duration(seconds: 10);

  final Map<String, DisplayFeed> _feeds = {};
  /// Displays whose video this device could not play: JPEG frames for them until the time here, then
  /// video is tried again (a failure can be passing: the host restarting, the link dropping as the
  /// player starts). The wait doubles with each failure ([videoRetryDelay]); a new connection to the
  /// host tries video again straight away.
  final Map<String, DateTime> _noVideo = {};
  final Map<String, int> _videoFails = {};
  final Map<String, Timer> _videoRetry = {};
  final Set<String> _wanted = {};
  WebSocketChannel? _channel;
  StreamSubscription? _sub;
  Timer? _retry;
  Timer? _staleTick;
  Timer? _statsTick;
  bool _downLogged = false;
  int _retryDelayMs = 500;
  bool _closed = false;

  Uri get uri => Uri(scheme: 'ws', host: host, port: port, path: '/ws');

  /// Feed for a display; created on first use. Call [want] to actually receive frames.
  DisplayFeed feed(String id) => _feeds.putIfAbsent(id, () {
        final f = DisplayFeed(id)
          ..onNeedKey = ((id) => _send(keyframeMessage(id)))
          ..onVideoFailed = _videoFailed;
        for (final d in displays) {
          if (d.id == id) f.brightness = d.brightness;
        }
        return f;
      });

  void _videoFailed(String id) {
    final fails = (_videoFails[id] ?? 0) + 1;
    _videoFails[id] = fails;
    final wait = videoRetryDelay(fails);
    _noVideo[id] = DateTime.now().add(wait);
    AppLog.info('video', '$id: JPEG frames; video is tried again in ${wait.inMinutes} min');
    if (_wanted.contains(id)) _send(subscribeMessage(id, maxFps));
    _videoRetry[id]?.cancel();
    _videoRetry[id] = Timer(wait, () {
      _videoRetry.remove(id);
      if (_closed || !_wanted.contains(id) || !_videoFor(id)) return;
      AppLog.info('video', '$id: trying video again');
      _send(subscribeMessage(id, maxFps, video: true));
    });
  }

  /// What this window shows, for the host's list of apps (sent when it changes).
  void setShows(String shows, {String? screen}) {
    if (shows == _shows && screen == _screen) return;
    _shows = shows;
    _screen = screen;
    AppLog.info('screen', 'shows: $shows');
    _send(showsMessage(shows, screen));
  }

  /// Sets which displays this client wants frames for.
  void want(Iterable<String> ids) {
    final next = ids.toSet();
    if (!setEquals(next, _wanted)) AppLog.info('screen', 'displays wanted: ${next.isEmpty ? '(none)' : next.join(', ')} at up to $maxFps fps');
    for (final id in _wanted.difference(next)) {
      _send(unsubscribeMessage(id));
      _feeds[id]?.stopVideo();
    }
    for (final id in next.difference(_wanted)) {
      _feeds[id]?.asked();
      _send(subscribeMessage(id, maxFps, video: _videoFor(id)));
    }
    _wanted
      ..clear()
      ..addAll(next);
  }

  bool _videoFor(String id) {
    final until = _noVideo[id];
    return videoSupported && (until == null || !DateTime.now().isBefore(until));
  }

  /// Turn the gauge data stream on or off. [formulas]: what components show, besides the gauges' values. [shown] false:
  /// nothing here shows a value. They come only now and then, enough to draw the gauges of the next page at once.
  void wantData(bool on, [Iterable<String> formulas = const [], bool shown = true]) {
    final next = on ? (formulas.toSet().toList()..sort()) : const <String>[], hz = !on ? 0 : shown ? dataHz : 2;
    if (hz == _wantHz && listEquals(next, _formulas)) return;
    _wantHz = hz;
    _formulas = next;
    _send(on ? subscribeDataMessage(hz, next) : unsubscribeDataMessage());
  }

  Future<Uint8List> _fetchPicture(String name) async {
    final http = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final request = await http.getUrl(Uri(scheme: 'http', host: host, port: port, pathSegments: ['asset', name]));
      final response = await request.close();
      if (response.statusCode != HttpStatus.ok) throw HttpException('status ${response.statusCode}');
      return await consolidateHttpClientResponseBytes(response);
    } finally {
      http.close(force: true);
    }
  }

  GaugeLayout? layout(String id) {
    for (final l in layouts) {
      if (l.id == id) return l;
    }
    return null;
  }

  ScreenInfo? screen(String id) {
    for (final s in screens) {
      if (s.id == id) return s;
    }
    return null;
  }

  void saveLayout(GaugeLayout l) => _send(saveLayoutMessage(l));
  void press(List<String> events) => _send(pressMessage(events));
  void hold(String id, List<String> down, List<String> up) => _send(holdMessage(id, down, up));
  void release(String id) => _send(releaseMessage(id));
  void touch(String display, String kind, Offset at) => _send(pointerMessage(display, kind, at.dx, at.dy));
  void zoom(String display, int steps, Offset at) => _send(zoomMessage(display, steps, at.dx, at.dy));
  bool takesTouch(String id) => displays.any((d) => d.id == id && d.touch);
  void deleteLayout(String id) => _send(deleteLayoutMessage(id));

  void setMaxFps(int fps) {
    maxFps = fps.clamp(1, 60);
    for (final id in _wanted) {
      _send(subscribeMessage(id, maxFps, video: _videoFor(id)));
    }
  }

  void start() {
    _closed = false;
    _staleTick ??= Timer.periodic(const Duration(milliseconds: 500), (_) {
      for (final id in _wanted) {
        _feeds[id]?.checkStale();
      }
    });
    // Once a minute: how many frames came and were shown, per display, and the app's memory (a leak shows
    // as a number that keeps growing).
    _statsTick ??= Timer.periodic(const Duration(minutes: 1), (_) {
      for (final id in _wanted) {
        AppLog.info('frames', '${feed(id).takeStats()} in the last minute');
      }
      AppLog.info('app', 'memory: ${ProcessInfo.currentRss >> 20} MB');
    });
    AppLog.info('link', 'connecting to $host:$port');
    _connect();
  }

  Future<void> _connect() async {
    if (_closed) return;
    state = LinkState.connecting;
    notifyListeners();
    final ch = IOWebSocketChannel.connect(uri, pingInterval: pingEvery);
    _channel = ch;
    try {
      await ch.ready.timeout(const Duration(seconds: 5));
    } catch (e) {
      // Close the attempt we give up on: on a slow network it can still connect later, and the host
      // would then keep a connection nobody uses (one per retry).
      _closeChannel(ch);
      if (_channel == ch) _onDown('Cannot reach $host:$port');
      return;
    }
    if (_closed || _channel != ch) return;
    state = LinkState.connected;
    AppLog.info('link', 'connected to $host:$port');
    _downLogged = false;
    lastError = null;
    paused = false;
    _retryDelayMs = 500;
    notifyListeners();
    _sub = ch.stream.listen(_onMessage, onDone: () => _onDown('Connection closed'), onError: (e) => _onDown('Connection lost'));
    // A new connection tries video again on displays it failed on (the failure may have been the link).
    _noVideo.clear();
    _send(helloMessage(clientName, {...info, 'shows': _shows, 'screen': _screen}));
    for (final id in _wanted) {
      _send(subscribeMessage(id, maxFps, video: _videoFor(id)));
    }
    if (_wantHz > 0) _send(subscribeDataMessage(_wantHz, _formulas));
  }

  void _onMessage(dynamic data) {
    if (data is Uint8List) {
      // (Not of a display that is no longer shown: a frame on its way then would start a decoder that nobody stops.)
      if (data.length > 3 && data[2] == 0x56) {
        final v = parseVideo(data);
        if (v != null && _wanted.contains(v.display)) feed(v.display).pushVideo(v);
        return;
      }
      final f = parseFrame(data);
      if (f != null && _wanted.contains(f.display)) feed(f.display).push(f);
      return;
    }
    if (data is List<int>) {
      _onMessage(Uint8List.fromList(data));
      return;
    }
    if (data is! String) return;
    final Map<String, dynamic> msg;
    try {
      msg = (jsonDecode(data) as Map).cast<String, dynamic>();
    } catch (_) {
      return;
    }
    switch (msg['type']) {
      case 'welcome':
        hostName = msg['host'] as String?;
        AppLog.info('link', 'host: $hostName, version ${msg['version'] ?? '?'}');
      case 'displays':
        displays = [for (final d in (msg['displays'] as List? ?? const [])) DisplayInfo.fromJson((d as Map).cast<String, dynamic>())];
        for (final d in displays) {
          _feeds[d.id]?.setBrightness(d.brightness);
        }
      case 'status':
        status = HostStatus.fromJson(msg);
        gaugeValues.setRefs({if (status.vfe != null) 'vfe': status.vfe!, if (status.vno != null) 'vno': status.vno!});
      case 'error':
        lastError = msg['message'] as String?;
        AppLog.warn('link', 'host says: $lastError');
      case 'control':
        canPress = msg['enabled'] == true && msg['allowed'] == true;
        AppLog.info('link', 'cockpit controls: ${canPress ? 'can press' : msg['reason'] == 'off' ? 'off on the host' : 'this device is not allowed on the host'}');
      case 'pressRefused':
        pressRefused = msg['message'] as String?;
        pressRefusedUntil = _until(4, () => pressRefusedUntil, () => pressRefusedUntil = null);
      case 'paused':
        paused = msg['paused'] == true;
        if (!paused) {
          for (final id in _wanted) {
            _feeds[id]?.asked();
          }
        }
        AppLog.info('link', paused ? 'paused from the host' : 'resumed from the host');
      case 'identify':
        identifyUntil = _until((msg['seconds'] as num?)?.toInt() ?? 8, () => identifyUntil, () => identifyUntil = null);
      case 'update': // the host is installing its update: the display PCs update too
        AppLog.info('update', 'the host is installing an update');
        Updater.instance.updateFromHost();
        return;
      case 'layouts':
        layouts = [for (final l in (msg['layouts'] as List? ?? const [])) GaugeLayout.fromJson((l as Map).cast<String, dynamic>())];
      case 'screens':
        screens = [for (final s in (msg['screens'] as List? ?? const [])) ScreenInfo.fromJson((s as Map).cast<String, dynamic>())];
      case 'dataVars':
        gaugeValues.setVars([for (final v in (msg['vars'] as List? ?? const [])) '$v']);
        return;
      case 'dataErrors':
        gaugeValues.unknown = {for (final k in (msg['errors'] as Map? ?? const {}).keys) '$k'};
        return;
      case 'data':
        gaugeValues.push([for (final v in (msg['v'] as List? ?? const [])) (v as num).toDouble()]);
        return; // gauges repaint on their own ticker; no rebuild needed
    }
    notifyListeners();
  }

  /// The time until something shows, [seconds] from now; it is taken away then, if no later one came meanwhile.
  DateTime _until(int seconds, DateTime? Function() now, void Function() end) {
    final time = Duration(seconds: seconds), until = DateTime.now().add(time);
    Timer(time, () {
      if (_closed || now() != until) return;
      end();
      notifyListeners();
    });
    return until;
  }

  void _closeChannel(WebSocketChannel ch) {
    try {
      ch.sink.close().catchError((_) {});
    } catch (_) {}
  }

  void _onDown(String why) {
    _sub?.cancel();
    _sub = null;
    final old = _channel;
    _channel = null;
    if (old != null) _closeChannel(old);
    if (_closed) return;
    if (state == LinkState.connected) _drops++;
    // Once per outage (retries repeat the same reason every few seconds).
    if (!_downLogged) AppLog.warn('link', '$why; retrying');
    _downLogged = true;
    state = LinkState.disconnected;
    lastError = why;
    notifyListeners();
    _retry?.cancel();
    _retry = Timer(Duration(milliseconds: _retryDelayMs), _connect);
    _retryDelayMs = (_retryDelayMs * 2).clamp(500, 5000);
  }

  void _send(String text) {
    if (state == LinkState.connected) _channel?.sink.add(text);
  }

  void close() {
    if (!_closed) AppLog.info('link', 'closed the connection to $host:$port');
    _closed = true;
    _retry?.cancel();
    for (final t in _videoRetry.values) {
      t.cancel();
    }
    _videoRetry.clear();
    _staleTick?.cancel();
    _staleTick = null;
    _statsTick?.cancel();
    _statsTick = null;
    _sub?.cancel();
    _channel?.sink.close();
    _channel = null;
    state = LinkState.disconnected;
  }

  @override
  void dispose() {
    close();
    for (final f in _feeds.values) {
      f.dispose();
    }
    gaugeValues.dispose();
    pictures.dispose();
    super.dispose();
  }
}

/// How long a display stays on JPEG frames after its video failed for the [fails]th time: 1 minute,
/// doubling each time, at most 30 minutes.
Duration videoRetryDelay(int fails) {
  final minutes = 1 << (fails - 1).clamp(0, 5);
  return Duration(minutes: minutes > 30 ? 30 : minutes);
}
