package ru.zvonok.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.os.PowerManager;
import android.os.Handler;
import android.os.Looper;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.view.Window;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Нативные мелочи: фоновая служба, входящий звонок поверх экрана блокировки. */
@CapacitorPlugin(name = "ZvNative")
public class ZvNativePlugin extends Plugin {
    static final String CH_CALL = "zv_calls2"; // без звука: мелодию играет ringPlay, её выбирают в настройках
    static final int CALL_ID = 2;
    private boolean online = false, call = false, screen = false;
    private ZvScreen shot;
    private JavaScriptReplyProxy page; // сюда уходят кадры экрана
    private ConnectivityManager.NetworkCallback netCb;

    /** Включили или выключили VPN, перешли с Wi-Fi на мобильный интернет — сообщаем странице, чтобы она переподключилась. */
    @Override
    public void load() {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) try {
            // страница говорит «ready» при запуске и «key», когда ей нужен опорный кадр
            WebViewCompat.addWebMessageListener(getBridge().getWebView(), "zvScreen", java.util.Collections.singleton(getBridge().getLocalUrl()), (view, message, origin, main, reply) -> {
                if (!main) return;
                page = reply;
                if ("key".equals(message.getData()) && shot != null) shot.key();
            });
        } catch (Exception ignored) { }
        try {
            ConnectivityManager cm = getContext().getSystemService(ConnectivityManager.class);
            netCb = new ConnectivityManager.NetworkCallback() {
                private String now = null;
                @Override
                public void onLinkPropertiesChanged(Network n, LinkProperties lp) {
                    String id = n + "/" + lp.getInterfaceName();
                    if (id.equals(now)) return;
                    boolean first = now == null;
                    now = id;
                    if (!first) notifyListeners("network", new JSObject());
                }
                @Override
                public void onLost(Network n) { now = ""; }
            };
            cm.registerDefaultNetworkCallback(netCb);
        } catch (Exception e) { netCb = null; }
    }

    @Override
    protected void handleOnDestroy() {
        endScreen(false);
        try { if (netCb != null) getContext().getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        netCb = null;
        super.handleOnDestroy();
    }

    private boolean quiet = false; // «Тише всех» включено
    private void apply() {
        Context c = getContext();
        Intent i = new Intent(c, ZvService.class);
        if (!online && !call && !screen) { c.stopService(i); return; }
        i.putExtra("call", call);
        i.putExtra("screen", screen);
        i.putExtra("quiet", quiet);
        ZvService.onQuiet = () -> ui.post(() -> notifyListeners("quiet", new JSObject()));
        try { ContextCompat.startForegroundService(c, i); } catch (Exception ignored) { }
    }

    @PluginMethod
    public void setTexts(PluginCall pc) {
        JSObject o = pc.getData();
        for (java.util.Iterator<String> it = o.keys(); it.hasNext(); ) { String k = it.next(); ZvService.TXT.put(k, o.optString(k)); }
        pc.resolve();
    }

    @PluginMethod
    public void setState(PluginCall pc) {
        online = pc.getBoolean("online", online);
        call = pc.getBoolean("call", call);
        quiet = call && pc.getBoolean("quiet", quiet);
        apply();
        pc.resolve();
    }

    @PluginMethod
    public void incomingCall(PluginCall pc) {
        Context c = getContext();
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CH_CALL, ZvService.t("chCalls", "Входящие звонки"), NotificationManager.IMPORTANCE_HIGH);
            ch.setSound(null, null);
            nm.deleteNotificationChannel("zv_calls");
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[] { 0, 800, 600, 800, 600, 800 });
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String name = pc.getString("name", "Rumpus");
        boolean video = Boolean.TRUE.equals(pc.getBoolean("video", false));
        Notification n = new NotificationCompat.Builder(c, CH_CALL)
            .setSmallIcon(R.drawable.ic_stat_zv)
            .setContentTitle(name)
            .setContentText(ZvService.t(video ? "ringVideo" : "ringVoice", video ? "Видеозвонок в Rumpus" : "Звонит вам в Rumpus"))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(pi)
            .setFullScreenIntent(pi, true)
            .setAutoCancel(true)
            .setOngoing(true)
            .setTimeoutAfter(50000)
            .build();
        if (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            nm.notify(CALL_ID, n);
        }
        pc.resolve();
    }

    private MediaPlayer ring = null;
    private final Runnable ringOff = this::ringEnd;

    /** Мелодия звонка: файл приложения, свой звук (base64) или системная. Громкость и беззвучный режим — как у обычного звонка. */
    @PluginMethod
    public void ringPlay(PluginCall pc) {
        ui.post(() -> {
            ringEnd();
            Context c = getContext();
            android.media.AudioManager am = c.getSystemService(android.media.AudioManager.class);
            if (am != null && am.getRingerMode() != android.media.AudioManager.RINGER_MODE_NORMAL) { pc.resolve(); return; }
            String file = pc.getString("file"), b64 = pc.getString("b64");
            for (int i = 0; i < 2 && ring == null; i++) { // не открылся выбранный звук — играем системный
                MediaPlayer p = new MediaPlayer();
                try {
                    p.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
                    if (i == 0 && b64 != null) {
                        java.io.File f = new java.io.File(c.getCacheDir(), "ring.wav");
                        try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT)); }
                        p.setDataSource(f.getAbsolutePath());
                    } else if (i == 0 && file != null && file.matches("snd/[a-z_]+\\.ogg")) {
                        try (android.content.res.AssetFileDescriptor a = c.getAssets().openFd("public/" + file)) { p.setDataSource(a.getFileDescriptor(), a.getStartOffset(), a.getLength()); }
                    } else {
                        android.net.Uri u = RingtoneManager.getActualDefaultRingtoneUri(c, RingtoneManager.TYPE_RINGTONE);
                        if (u == null) { p.release(); break; } // в системе звонок «без звука»
                        p.setDataSource(c, u);
                    }
                    float v = pc.getFloat("vol", 1f); p.setVolume(v, v);
                    p.setLooping(true); p.prepare(); p.start(); ring = p;
                } catch (Exception e) { android.util.Log.w("zv", "ring " + e); p.release(); }
            }
            ui.postDelayed(ringOff, 55000);
            pc.resolve();
        });
    }

    private void ringEnd() {
        ui.removeCallbacks(ringOff);
        if (ring != null) { try { ring.stop(); } catch (Exception e) { /* уже остановлен */ } ring.release(); ring = null; }
    }

    @PluginMethod
    public void ringStop(PluginCall pc) { ui.post(this::ringEnd); pc.resolve(); }

    @PluginMethod
    public void cancelCall(PluginCall pc) {
        getContext().getSystemService(NotificationManager.class).cancel(CALL_ID);
        pc.resolve();
    }

    /** Показать экран: система спрашивает разрешение, служба получает право, кодек начинает отдавать кадры странице. */
    @PluginMethod
    public void screenStart(PluginCall pc) {
        if (page == null) { pc.reject("old webview"); return; }
        endScreen(false);
        startActivityForResult(pc, getContext().getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(), "screenResult");
    }

    @ActivityCallback
    private void screenResult(PluginCall pc, ActivityResult res) {
        if (pc == null) return;
        if (res.getResultCode() != Activity.RESULT_OK || res.getData() == null) { pc.reject("denied", "DENIED"); return; }
        final Intent data = res.getData();
        ZvService.onStop = () -> ui.post(() -> endScreen(true));
        ZvService.onScreen = () -> ui.post(() -> {
            try {
                shot = new ZvScreen(getContext(), getContext().getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK, data),
                    pc.getInt("side", 1280), pc.getInt("fps", 30), pc.getInt("kbps", 6000), Boolean.TRUE.equals(pc.getBoolean("audio", false)),
                    (b) -> ui.post(() -> { if (page != null && screen) try { page.postMessage(b); } catch (Exception ignored) { } }),
                    () -> ui.post(() -> endScreen(true)));
                pc.resolve();
            } catch (Exception e) { endScreen(false); pc.reject(String.valueOf(e)); }
        });
        screen = true;
        apply();
        // служба не получила право на показ — не оставляем человека ждать
        ui.postDelayed(() -> { if (ZvService.onScreen != null) { endScreen(false); pc.reject("service"); } }, 6000);
    }

    @PluginMethod
    public void screenStop(PluginCall pc) { ui.post(() -> endScreen(false)); pc.resolve(); }

    private void endScreen(boolean tell) {
        ZvService.onScreen = null;
        if (shot != null) { ZvScreen s = shot; shot = null; s.stop(); }
        if (!screen) return;
        screen = false;
        apply();
        if (tell) notifyListeners("screenEnd", new JSObject());
    }

    /** Свернуть приложение (кнопка «Назад» на главном экране). */
    @PluginMethod
    public void minimize(PluginCall pc) {
        getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true));
        pc.resolve();
    }

    /** Полосы системы (часы сверху, жест снизу) в цвет темы. */
    @PluginMethod
    public void bars(PluginCall pc) {
        final int col;
        try { col = Color.parseColor(pc.getString("color", "#0b0c0f")); } catch (Exception e) { pc.reject("color"); return; }
        final boolean light = Boolean.TRUE.equals(pc.getBoolean("light", false));
        getActivity().runOnUiThread(() -> {
            Window w = getActivity().getWindow();
            w.setStatusBarColor(col); w.setNavigationBarColor(col); w.getDecorView().setBackgroundColor(col);
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
            c.setAppearanceLightStatusBars(light); c.setAppearanceLightNavigationBars(light);
        });
        pc.resolve();
    }

    @PluginMethod
    public void info(PluginCall pc) {
        JSObject r = new JSObject();
        try { r.put("version", getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName); } catch (Exception e) { r.put("version", "?"); }
        pc.resolve(r);
    }

    private PowerManager.WakeLock prox;

    private static boolean isHeadset(int t) {
        return t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
            || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_USB_HEADSET
            || (Build.VERSION.SDK_INT >= 31 && t == AudioDeviceInfo.TYPE_BLE_HEADSET);
    }

    /** Куда идёт звук разговора: speaker — громкая связь, earpiece — динамик у уха, off — звонок закончен. */
    @PluginMethod
    public void audioRoute(PluginCall pc) {
        String r = pc.getString("route", "speaker");
        boolean headset = applyRoute(r);
        // встроенный браузер сам включает громкую связь, когда открывает микрофон, —
        // повторяем выбор чуть позже, чтобы он остался за человеком
        if (!"off".equals(r)) {
            routeWant = r;
            final int gen = ++routeGen;
            for (int ms : new int[] { 500, 1500, 4000 }) ui.postDelayed(() -> { if (gen == routeGen && routeWant != null) applyRoute(routeWant); }, ms);
        } else { routeWant = null; routeGen++; }
        JSObject o = new JSObject();
        o.put("headset", headset);
        pc.resolve(o);
    }
    private final Handler ui = new Handler(Looper.getMainLooper());
    private String routeWant = null;
    private int routeGen = 0;
    private boolean volFixed = false;

    private boolean applyRoute(String r) {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        boolean headset = false;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (isHeadset(d.getType())) headset = true;
        if ("off".equals(r)) {
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice(); else am.setSpeakerphoneOn(false);
            am.setMode(AudioManager.MODE_NORMAL);
            proximity(false);
            if (getActivity() != null) getActivity().setVolumeControlStream(AudioManager.USE_DEFAULT_STREAM_TYPE);
            volFixed = false;
            return headset;
        }
        am.setMode(AudioManager.MODE_IN_COMMUNICATION);
        boolean speaker = "speaker".equals(r);
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo pick = null;
            for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                int t = d.getType();
                // наушники главнее: если подключены, звук идёт в них
                if (headset && isHeadset(t)) { pick = d; break; }
                if (speaker && t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) pick = d;
                if (!speaker && t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) pick = d;
            }
            if (pick != null) am.setCommunicationDevice(pick);
            else if (!speaker) am.clearCommunicationDevice();
        }
        // и старый способ — на части телефонов с Android 12+ работает только он
        am.setSpeakerphoneOn(speaker && !headset);
        // кнопки громкости во время разговора меняют громкость разговора, а не музыки
        if (getActivity() != null) getActivity().setVolumeControlStream(AudioManager.STREAM_VOICE_CALL);
        // разговор еле слышно — один раз за звонок поднимаем громкость разговора до 70 %
        if (!volFixed) {
            volFixed = true;
            int max = am.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL), cur = am.getStreamVolume(AudioManager.STREAM_VOICE_CALL);
            int want = Math.round(max * 0.7f);
            if (cur < want) try { am.setStreamVolume(AudioManager.STREAM_VOICE_CALL, want, 0); } catch (Exception ignored) { }
        }
        // у уха экран гаснет, чтобы не нажать щекой
        proximity(!speaker && !headset);
        return headset;
    }

    private void proximity(boolean on) {
        try {
            if (on) {
                if (prox == null) {
                    PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                    if (!pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return;
                    prox = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "zvonok:ear");
                }
                if (!prox.isHeld()) prox.acquire(4 * 3600 * 1000L);
            } else if (prox != null && prox.isHeld()) prox.release();
        } catch (Exception ignored) { }
    }
}
