package dev.cockpitcast.cockpitcast

import android.media.MediaCodec
import android.media.MediaFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import io.flutter.view.TextureRegistry
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

// Video from the host (H.264, see docs/protocol.md): one hardware decoder (MediaCodec) per display,
// drawing straight into a Flutter texture. Dart (lib/video.dart) creates a decoder, hands it each
// access unit as it arrives and shows the texture.
//
// Channel "cockpitcast/video":
//   create -> texture id; decode {id, data, key, width, height}; release {id}
//   to Dart: frames {id, count, width, height} every half second while frames are drawn;
//            needKey {id} (it lost frames and waits for a keyframe); error {id, message} (use JPEG frames).
class VideoDecoders(private val textures: TextureRegistry, messenger: BinaryMessenger) : MethodChannel.MethodCallHandler {
    private val channel = MethodChannel(messenger, "cockpitcast/video")
    private val main = Handler(Looper.getMainLooper())
    private val decoders = HashMap<Long, Decoder>()

    init {
        channel.setMethodCallHandler(this)
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "create" -> {
                val d = Decoder(textures.createSurfaceProducer(TextureRegistry.SurfaceLifecycle.manual))
                decoders[d.id] = d
                result.success(d.id)
            }
            "decode" -> {
                val d = decoders[(call.argument<Number>("id") ?: -1).toLong()]
                val data = call.argument<ByteArray>("data")
                if (d != null && data != null) {
                    d.push(AccessUnit(data, call.argument<Boolean>("key") == true, call.argument<Int>("width") ?: 0, call.argument<Int>("height") ?: 0))
                }
                result.success(null)
            }
            "release" -> {
                decoders.remove((call.argument<Number>("id") ?: -1).toLong())?.release()
                result.success(null)
            }
            else -> result.notImplemented()
        }
    }

    fun releaseAll() {
        for (d in decoders.values) d.release()
        decoders.clear()
    }

    private fun send(method: String, args: Map<String, Any>) = main.post { channel.invokeMethod(method, args) }

    private class AccessUnit(val data: ByteArray, val key: Boolean, val width: Int, val height: Int)

    private inner class Decoder(private val producer: TextureRegistry.SurfaceProducer) {
        val id: Long = producer.id()
        private val queue = LinkedBlockingQueue<AccessUnit>()
        @Volatile private var running = true
        @Volatile private var surfaceOk = true
        @Volatile private var resetCodec = false
        private var codec: MediaCodec? = null
        private var width = 0
        private var height = 0
        private var waitingKey = true
        private var drawn = 0
        private var reportedAt = 0L
        private val thread = Thread({ loop() }, "video-$id")

        init {
            producer.setCallback(object : TextureRegistry.SurfaceProducer.Callback {
                override fun onSurfaceAvailable() {
                    surfaceOk = true
                    resetCodec = true
                }

                override fun onSurfaceCleanup() {
                    surfaceOk = false
                    resetCodec = true
                }
            })
            thread.start()
        }

        fun push(u: AccessUnit) {
            queue.offer(u)
        }

        fun release() {
            running = false
            thread.interrupt()
        }

        private fun needKey() {
            if (waitingKey) return
            waitingKey = true
            send("needKey", mapOf("id" to id))
        }

        private fun loop() {
            val info = MediaCodec.BufferInfo()
            var pts = 0L
            try {
                while (running) {
                    if (resetCodec) {
                        resetCodec = false
                        stopCodec()
                        waitingKey = false
                        needKey()
                    }
                    // Fallen behind (the device is slower than the stream): skip to the next keyframe.
                    if (queue.size > 8) {
                        queue.clear()
                        needKey()
                    }
                    val u = try { queue.poll(10, TimeUnit.MILLISECONDS) } catch (e: InterruptedException) { null }
                    if (u != null && surfaceOk) {
                        if (u.key) waitingKey = false
                        if (!waitingKey) {
                            if (codec == null || u.width != width || u.height != height) {
                                if (u.key) startCodec(u.width, u.height) else needKey()
                            }
                            val c = codec
                            if (c != null && !waitingKey) {
                                val i = c.dequeueInputBuffer(20_000)
                                if (i >= 0) {
                                    val buf = c.getInputBuffer(i)!!
                                    buf.clear()
                                    buf.put(u.data)
                                    c.queueInputBuffer(i, 0, u.data.size, pts, 0)
                                    pts += 33_333
                                } else {
                                    needKey() // the decoder is full: this frame is lost, the next ones need a keyframe
                                }
                            }
                        }
                    }
                    // Draw every decoded frame as soon as it is ready.
                    val c = codec ?: continue
                    while (true) {
                        val o = c.dequeueOutputBuffer(info, 0)
                        if (o >= 0) {
                            c.releaseOutputBuffer(o, true)
                            drawn++
                        } else break
                    }
                    val now = System.currentTimeMillis()
                    if (drawn > 0 && now - reportedAt >= 500) {
                        send("frames", mapOf("id" to id, "count" to drawn, "width" to width, "height" to height))
                        drawn = 0
                        reportedAt = now
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "video $id: decoder failed", e)
                send("error", mapOf("id" to id, "message" to (e.message ?: e.javaClass.simpleName)))
            } finally {
                stopCodec()
                // Flutter: textures are released on the main thread only. (The app may be closing: the texture is gone then.)
                main.post { try { producer.release() } catch (e: Exception) { Log.w(TAG, "video $id: release", e) } }
            }
        }

        private fun startCodec(w: Int, h: Int) {
            stopCodec()
            width = w
            height = h
            producer.setSize(w, h)
            val f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h)
            // Show each frame as soon as it is decoded: no reordering, nothing held back.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) f.setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
            // Older Qualcomm decoders: low latency, and frames out in decode order (we send no B-frames).
            // Other decoders ignore these.
            f.setInteger("vendor.qti-ext-dec-low-latency.enable", 1)
            f.setInteger("vendor.qti-ext-dec-picture-order.enable", 1)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) f.setInteger(MediaFormat.KEY_PRIORITY, 0) // real time
            val c = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
            codec = c // before configure/start: if they fail, stopCodec() still releases it
            c.configure(f, producer.surface, null, 0)
            c.start()
            Log.i(TAG, "video $id: ${c.name}, ${w}x$h")
        }

        private fun stopCodec() {
            val c = codec ?: return
            codec = null
            try { c.stop() } catch (_: Exception) {}
            try { c.release() } catch (_: Exception) {}
        }
    }

    companion object {
        private const val TAG = "CockpitCast"
    }
}
