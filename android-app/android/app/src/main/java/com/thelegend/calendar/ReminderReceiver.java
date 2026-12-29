package com.thelegend.calendar;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.Set;

/** 闹钟响了 → 显示通知；手机重开机 / App 更新后 → 重新排提醒 */
public class ReminderReceiver extends BroadcastReceiver {
    static final String EXTRA_KEY = "key", EXTRA_TITLE = "title", EXTRA_BODY = "body", EXTRA_URL = "url";
    static final String CHANNEL = "reminders";

    @Override
    public void onReceive(Context c, Intent intent) {
        String action = intent.getAction() == null ? "" : intent.getAction();
        if (action.equals(Intent.ACTION_BOOT_COMPLETED) || action.equals(Intent.ACTION_MY_PACKAGE_REPLACED) || action.equals("android.intent.action.QUICKBOOT_POWERON")) {
            SyncWorker.runNow(c);
            SyncWorker.schedulePeriodic(c);
            return;
        }
        String key = intent.getStringExtra(EXTRA_KEY);
        if (key == null) return;
        Set<String> keys = ReminderStore.scheduled(c);
        if (keys.remove(key)) ReminderStore.setScheduled(c, keys);
        show(c, key, intent.getStringExtra(EXTRA_TITLE), intent.getStringExtra(EXTRA_BODY), intent.getStringExtra(EXTRA_URL));
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        boolean zh = ReminderStore.lang(c).startsWith("zh");
        NotificationChannel ch = new NotificationChannel(CHANNEL, zh ? "活动提醒" : "Event reminders", NotificationManager.IMPORTANCE_HIGH);
        ch.enableVibration(true);
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    static void show(Context c, String key, String title, String body, String url) {
        ensureChannel(c);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (url != null && !url.isEmpty()) open.putExtra(EXTRA_URL, url);
        PendingIntent tap = PendingIntent.getActivity(c, key.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notify).setContentTitle(title == null || title.isEmpty() ? "The Legend" : title)
            .setContentText(body == null ? "" : body).setStyle(new NotificationCompat.BigTextStyle().bigText(body == null ? "" : body))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setAutoCancel(true).setContentIntent(tap)
            .setColor(0xFF2563EB).setDefaults(NotificationCompat.DEFAULT_ALL);
        try { NotificationManagerCompat.from(c).notify(key.hashCode(), b.build()); } catch (SecurityException ignored) { }
    }
}
