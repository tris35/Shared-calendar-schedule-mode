package com.thelegend.calendar;

import android.Manifest;
import android.app.AlarmManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * 网页 App 叫这个：
 * - sync：把登录资料存在手机里，马上（之后每 15 分钟）向伺服器拿接下来 14 天的提醒，用手机自己的闹钟排好
 * - clear：登出 → 取消全部提醒
 * - status / askNotifications / askBattery / askExact：检查和请求「通知」「不限制后台」「准时闹钟」
 */
@CapacitorPlugin(name = "Reminders", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class RemindersPlugin extends Plugin {

    @PluginMethod
    public void sync(PluginCall call) {
        String apiBase = call.getString("apiBase", ""), token = call.getString("token", ""), lang = call.getString("lang", "en");
        if (!apiBase.startsWith("https://") || token.isEmpty()) { call.reject("missing apiBase or token"); return; }
        ReminderStore.saveLogin(getContext(), apiBase, token, lang);
        SyncWorker.runNow(getContext());
        SyncWorker.schedulePeriodic(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        ReminderStore.clearLogin(getContext());
        ReminderScheduler.cancelAll(getContext());
        SyncWorker.cancel(getContext());
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled());
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        r.put("battery", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        r.put("exact", Build.VERSION.SDK_INT < 31 || (am != null && am.canScheduleExactAlarms()));
        r.put("scheduled", ReminderStore.scheduledCount(c));
        r.put("lastSync", ReminderStore.lastSync(c));
        call.resolve(r);
    }

    @PluginMethod
    public void askNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) { status(call); return; }
        requestPermissionForAlias("notifications", call, "afterNotifications");
    }

    @PermissionCallback
    private void afterNotifications(PluginCall call) { status(call); }

    /** 系统视窗「允许在后台运行？」 */
    @PluginMethod
    public void askBattery(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** Android 12 以上：允许准时闹钟 */
    @PluginMethod
    public void askExact(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31) { call.resolve(); return; }
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** 测试：seconds 秒后响一个（检查锁屏时会不会准时响） */
    @PluginMethod
    public void testAlarm(PluginCall call) {
        int sec = call.getInt("seconds", 60);
        String title = call.getString("title", "Test");
        ReminderScheduler.schedule(getContext(), "test-" + System.currentTimeMillis(), System.currentTimeMillis() + sec * 1000L, title, call.getString("body", ""), "");
        call.resolve();
    }
}
