// Running under flutter-pi (Raspberry Pi): options from COCKPITCAST_ARGS, and the video pipeline.
// The pipeline itself only runs on the board (tested there by hand: PFD as H.264 at about 29 frames a
// second on a Pi 2, against about 7 a second as JPEG).

import 'package:cockpitcast/main.dart';
import 'package:cockpitcast/video_flutterpi.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the command line wins over COCKPITCAST_ARGS', () {
    expect(appArgs(['--screen', '2'], {'COCKPITCAST_ARGS': '--screen 3'}), ['--screen', '2']);
  });

  test('without a command line the options come from COCKPITCAST_ARGS', () {
    expect(appArgs([], {'COCKPITCAST_ARGS': '  --screen 3   --name  Pi  '}), ['--screen', '3', '--name', 'Pi']);
    expect(appArgs([], {}), isEmpty);
    expect(appArgs([], {'COCKPITCAST_ARGS': '   '}), isEmpty);
  });

  test('the pipeline reads the stream from the local socket and decodes it in hardware', () {
    final p = FlutterPiVideoDecoder.pipeline(41234);
    expect(p, contains('tcpclientsrc host=127.0.0.1 port=41234'));
    expect(p, contains('v4l2h264dec'));
    expect(p, contains('appsink name=sink')); // flutter-pi looks the sink up by this name
    // Pictures carry their arrival time: made-up timestamps drift from the host's real frame rate, and
    // after a few minutes the sink drops nearly every picture as late.
    expect(p, contains('tcpclientsrc host=127.0.0.1 port=41234 do-timestamp=true'));
    // Shown as soon as decoded (flutter-pi with the sink sync change), with a fallback slack.
    expect(p, contains('appsink name=sink sync=false ts-offset=50000000'));
  });
}
