package ru.zvonok.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Нативные мелочи: фоновая служба, входящий звонок поверх экрана блокировки. */
@CapacitorPlugin(name = "ZvNative")
public class ZvNativePlugin extends Plugin {
    static final String CH_CALL = "zv_calls";
    static final int CALL_ID = 2;
    private boolean online = false, call = false;

    private void apply() {
        Context c = getContext();
        Intent i = new Intent(c, ZvService.class);
        if (!online && !call) { c.stopService(i); return; }
        i.putExtra("call", call);
        try { ContextCompat.startForegroundService(c, i); } catch (Exception ignored) { }
    }

    @PluginMethod
    public void setState(PluginCall pc) {
        online = pc.getBoolean("online", online);
        call = pc.getBoolean("call", call);
        apply();
        pc.resolve();
    }

    @PluginMethod
    public void incomingCall(PluginCall pc) {
        Context c = getContext();
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CH_CALL, "Входящие звонки", NotificationManager.IMPORTANCE_HIGH);
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[] { 0, 800, 600, 800, 600, 800 });
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String name = pc.getString("name", "Созвон");
        boolean video = Boolean.TRUE.equals(pc.getBoolean("video", false));
        Notification n = new NotificationCompat.Builder(c, CH_CALL)
            .setSmallIcon(R.drawable.ic_stat_zv)
            .setContentTitle(name)
            .setContentText(video ? "Видеозвонок в Созвоне" : "Звонит вам в Созвоне")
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

    @PluginMethod
    public void cancelCall(PluginCall pc) {
        getContext().getSystemService(NotificationManager.class).cancel(CALL_ID);
        pc.resolve();
    }

    /** Свернуть приложение (кнопка «Назад» на главном экране). */
    @PluginMethod
    public void minimize(PluginCall pc) {
        getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true));
        pc.resolve();
    }

    @PluginMethod
    public void info(PluginCall pc) {
        JSObject r = new JSObject();
        try { r.put("version", getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName); } catch (Exception e) { r.put("version", "?"); }
        pc.resolve(r);
    }
}
