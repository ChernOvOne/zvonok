package ru.zvonok.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Process;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.Surface;
import java.nio.ByteBuffer;

/**
 * Показ экрана телефона: система рисует экран на поверхность кодека, наружу уходят сжатые кадры H.264 и звук приложений.
 * Кусок: 1-й байт — вид (1 опорный кадр, 2 обычный, 3 звук), с 8-го — время в мкс, с 16-го — данные.
 */
class ZvScreen {
    interface Out { void take(byte[] b); }

    private final MediaProjection mp;
    private final int side, fps, kbps, dpi;
    private final Out out;
    private final HandlerThread th = new HandlerThread("zv-screen");
    private final Handler h;
    private final DisplayManager dm;
    private DisplayManager.DisplayListener turn;
    private MediaCodec codec;
    private Surface surface;
    private VirtualDisplay vd;
    private AudioRecord rec;
    private volatile boolean on = true;
    private int w, ht;
    private byte[] conf = new byte[0];

    ZvScreen(Context c, MediaProjection mp, int side, int fps, int kbps, boolean audio, Out out, Runnable ended) throws Exception {
        this.mp = mp; this.side = side; this.fps = fps; this.kbps = kbps; this.out = out;
        dm = c.getSystemService(DisplayManager.class);
        DisplayMetrics m = real();
        dpi = m.densityDpi;
        th.start();
        h = new Handler(th.getLooper());
        mp.registerCallback(new MediaProjection.Callback() {
            @Override public void onStop() { if (on) ended.run(); }
            // выбрали одно приложение или повернули телефон
            @Override public void onCapturedContentResize(int cw, int ch) { resize(cw, ch); }
        }, h);
        size(m.widthPixels, m.heightPixels);
        make();
        vd = mp.createVirtualDisplay("zvonok", w, ht, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, surface, null, h);
        if (Build.VERSION.SDK_INT < 34) {
            turn = new DisplayManager.DisplayListener() {
                @Override public void onDisplayAdded(int id) { }
                @Override public void onDisplayRemoved(int id) { }
                @Override public void onDisplayChanged(int id) { if (id == Display.DEFAULT_DISPLAY) { DisplayMetrics x = real(); resize(x.widthPixels, x.heightPixels); } }
            };
            dm.registerDisplayListener(turn, h);
        }
        if (audio && Build.VERSION.SDK_INT >= 29) sound();
    }

    private DisplayMetrics real() { DisplayMetrics m = new DisplayMetrics(); dm.getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(m); return m; }

    /** Длинная сторона не больше side; кодеки любят стороны, кратные 16. */
    private boolean size(int cw, int ch) {
        float k = Math.min(1f, side / (float) Math.max(cw, ch));
        int a = Math.max(16, Math.round(cw * k / 16) * 16), b = Math.max(16, Math.round(ch * k / 16) * 16);
        if (a == w && b == ht) return false;
        w = a; ht = b;
        return true;
    }

    private void make() throws Exception {
        MediaFormat f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, ht);
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        f.setInteger(MediaFormat.KEY_BIT_RATE, kbps * 1000);
        f.setInteger(MediaFormat.KEY_FRAME_RATE, fps);
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 5);
        f.setInteger(MediaFormat.KEY_PRIORITY, 0);
        f.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100000); // неподвижный экран тоже отдаёт кадры: новый зритель не ждёт
        if (Build.VERSION.SDK_INT >= 29) f.setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER, fps);
        final MediaCodec c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        c.setCallback(new MediaCodec.Callback() {
            @Override public void onInputBufferAvailable(MediaCodec x, int i) { }
            @Override public void onOutputFormatChanged(MediaCodec x, MediaFormat y) { }
            @Override public void onError(MediaCodec x, MediaCodec.CodecException e) { }
            @Override public void onOutputBufferAvailable(MediaCodec x, int i, MediaCodec.BufferInfo b) {
                if (x != codec || !on) return;
                try {
                    ByteBuffer d = x.getOutputBuffer(i);
                    if (d != null && b.size > 0) {
                        d.position(b.offset); d.limit(b.offset + b.size);
                        if ((b.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) { conf = new byte[b.size]; d.get(conf); }
                        else {
                            boolean key = (b.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
                            int pre = key ? conf.length : 0;
                            byte[] o = head(key ? 1 : 2, b.presentationTimeUs, pre + b.size);
                            if (pre > 0) System.arraycopy(conf, 0, o, 16, pre);
                            d.get(o, 16 + pre, b.size);
                            out.take(o);
                        }
                    }
                    x.releaseOutputBuffer(i, false);
                } catch (IllegalStateException ignored) { }
            }
        }, h);
        c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        surface = c.createInputSurface();
        codec = c;
        c.start();
    }

    private static byte[] head(int kind, long us, int n) { byte[] o = new byte[16 + n]; o[0] = (byte) kind; ByteBuffer.wrap(o).putLong(8, us); return o; }

    private void resize(int cw, int ch) {
        if (!on || vd == null || !size(cw, ch)) return;
        MediaCodec old = codec; Surface os = surface;
        try { make(); vd.resize(w, ht, dpi); vd.setSurface(surface); } catch (Exception ignored) { return; }
        try { old.stop(); } catch (Exception ignored) { }
        old.release(); os.release();
    }

    void key() { h.post(() -> { try { Bundle b = new Bundle(); b.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0); codec.setParameters(b); } catch (Exception ignored) { } }); }

    /** Звук других приложений; себя не берём, иначе собеседники слышали бы сами себя. */
    @SuppressLint({ "MissingPermission", "NewApi" })
    private void sound() {
        try {
            AudioPlaybackCaptureConfiguration cfg = new AudioPlaybackCaptureConfiguration.Builder(mp)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .excludeUid(Process.myUid()).build();
            AudioFormat f = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(48000).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build();
            rec = new AudioRecord.Builder().setAudioFormat(f).setBufferSizeInBytes(3840 * 8).setAudioPlaybackCaptureConfig(cfg).build();
            rec.startRecording();
        } catch (Exception e) { rec = null; return; }
        new Thread(() -> {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
            int quiet = 0; long n = 0;
            while (on) {
                byte[] o = head(3, n * 10000L, 1920);
                int got = 0;
                while (got < 1920 && on) { int r = rec.read(o, 16 + got, 1920 - got); if (r <= 0) return; got += r; }
                n++;
                boolean any = false;
                for (int i = 16; i < o.length; i += 8) if (o[i] != 0 || o[i + 1] != 0) { any = true; break; }
                quiet = any ? 0 : quiet + 1;
                if (quiet < 50 && on) out.take(o); // в тишине ничего не шлём
            }
        }, "zv-sound").start();
    }

    void stop() {
        on = false;
        if (turn != null) dm.unregisterDisplayListener(turn);
        if (rec != null) try { rec.stop(); rec.release(); } catch (Exception ignored) { }
        h.post(() -> {
            try { if (vd != null) vd.release(); } catch (Exception ignored) { }
            try { codec.stop(); } catch (Exception ignored) { }
            try { codec.release(); surface.release(); } catch (Exception ignored) { }
            try { mp.stop(); } catch (Exception ignored) { }
            th.quitSafely();
        });
    }
}
