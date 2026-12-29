package com.thelegend.calendar;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.Set;

/** 用手机自己的闹钟排提醒（跟手机自带的日历、时钟一样，锁屏也会准时响） */
final class ReminderScheduler {
    private static PendingIntent pi(Context c, String key, String title, String body, String url) {
        Intent i = new Intent(c, ReminderReceiver.class).setAction("com.thelegend.calendar.REMINDER." + key)
            .putExtra(ReminderReceiver.EXTRA_KEY, key).putExtra(ReminderReceiver.EXTRA_TITLE, title)
            .putExtra(ReminderReceiver.EXTRA_BODY, body).putExtra(ReminderReceiver.EXTRA_URL, url);
        return PendingIntent.getBroadcast(c, key.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void schedule(Context c, String key, long at, String title, String body, String url) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent p = pi(c, key, title, body, url);
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
    }

    static void cancel(Context c, String key) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pi(c, key, "", "", ""));
    }

    static void cancelAll(Context c) {
        Set<String> keys = ReminderStore.scheduled(c);
        for (String k : keys) cancel(c, k);
        ReminderStore.setScheduled(c, new java.util.HashSet<>());
    }
}
