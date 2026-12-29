package com.thelegend.calendar;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.HashSet;
import java.util.Set;

/** 存在手机里的资料：登录资料、已经排好的提醒 key */
final class ReminderStore {
    private static SharedPreferences p(Context c) { return c.getSharedPreferences("reminders", Context.MODE_PRIVATE); }

    static void saveLogin(Context c, String apiBase, String token, String lang) {
        p(c).edit().putString("apiBase", apiBase).putString("token", token).putString("lang", lang).apply();
    }
    static void clearLogin(Context c) { p(c).edit().remove("token").apply(); }
    static String apiBase(Context c) { return p(c).getString("apiBase", ""); }
    static String token(Context c) { return p(c).getString("token", ""); }
    static String lang(Context c) { return p(c).getString("lang", "en"); }

    static Set<String> scheduled(Context c) { return new HashSet<>(p(c).getStringSet("keys", new HashSet<>())); }
    static void setScheduled(Context c, Set<String> keys) { p(c).edit().putStringSet("keys", new HashSet<>(keys)).apply(); }
    static int scheduledCount(Context c) { return scheduled(c).size(); }

    static void setLastSync(Context c, long t) { p(c).edit().putLong("lastSync", t).apply(); }
    static long lastSync(Context c) { return p(c).getLong("lastSync", 0); }
}
