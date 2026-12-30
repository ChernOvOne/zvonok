package ru.zvonok.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/** Держит Созвон в сети в фоне, а во время разговора — микрофон. */
public class ZvService extends Service {
    static final String CH = "zv_online";
    static final int ID = 1;
    private PowerManager.WakeLock wake;
    // тексты уведомлений приходят из интерфейса на выбранном языке; по умолчанию — русские
    static final java.util.Map<String, String> TXT = new java.util.HashMap<>();
    /** Служба поднялась с правом на показ экрана — можно начинать; кнопка «Остановить» в уведомлении. */
    static Runnable onScreen = null, onStop = null, onQuiet = null;
    static String t(String k, String def) { String v = TXT.get(k); return v == null || v.isEmpty() ? def : v; }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CH, t("chOnline", "Созвон в сети"), NotificationManager.IMPORTANCE_LOW);
        ch.setDescription(t("chOnlineDesc", "Значок, пока Созвон работает в фоне"));
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.getBooleanExtra("stopScreen", false)) { if (onStop != null) onStop.run(); return START_NOT_STICKY; }
        if (intent != null && intent.getBooleanExtra("flipQuiet", false)) { if (onQuiet != null) onQuiet.run(); return START_NOT_STICKY; }
        boolean call = intent != null && intent.getBooleanExtra("call", false), scr = intent != null && intent.getBooleanExtra("screen", false);
        ensureChannel(this);
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, CH)
            .setSmallIcon(R.drawable.ic_stat_zv)
            .setContentTitle(scr ? t("scrTitle", "Вы показываете экран") : call ? t("callTitle", "Идёт разговор") : t("onTitle", "Созвон в сети"))
            .setContentText(call ? t("callText", "Нажмите, чтобы вернуться в Созвон") : t("onText", "Звонки и сообщения будут приходить"))
            .setContentIntent(pi)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(call ? NotificationCompat.CATEGORY_CALL : NotificationCompat.CATEGORY_SERVICE);
        if (scr) nb.addAction(0, t("scrStop", "Остановить показ"), PendingIntent.getService(this, 3, new Intent(this, ZvService.class).putExtra("stopScreen", true), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        if (call) nb.addAction(0, intent.getBooleanExtra("quiet", false) ? t("quietOff", "Вернуть громкость") : t("quietOn", "Тише всех"), PendingIntent.getService(this, 4, new Intent(this, ZvService.class).putExtra("flipQuiet", true), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Notification n = nb.build();
        int type = 0;
        if (Build.VERSION.SDK_INT >= 34) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;
            if (call) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        } else if (Build.VERSION.SDK_INT >= 30 && call) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        }
        if (scr && Build.VERSION.SDK_INT >= 29) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
        try {
            ServiceCompat.startForeground(this, ID, n, type);
            if (scr && onScreen != null) { Runnable r = onScreen; onScreen = null; r.run(); }
        } catch (Exception e) {
            // микрофон в фоне не разрешён (например, нет разрешения) — остаёмся просто «в сети»
            int t = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
            try { ServiceCompat.startForeground(this, ID, n, t); } catch (Exception ignored) { stopSelf(); }
        }
        // во время разговора не даём процессору засыпать
        if (call && wake == null) {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zvonok:call");
            wake.acquire(6 * 3600 * 1000L);
        } else if (!call) releaseWake();
        return START_NOT_STICKY;
    }

    private void releaseWake() { if (wake != null) { if (wake.isHeld()) wake.release(); wake = null; } }

    @Override
    public void onDestroy() { releaseWake(); super.onDestroy(); }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
