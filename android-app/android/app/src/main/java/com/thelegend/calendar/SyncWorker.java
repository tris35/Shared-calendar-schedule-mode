package com.thelegend.calendar;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 向伺服器拿「接下来 14 天的提醒」，跟手机里排好的比：新的排上、改了或删掉的取消。
 * 每 15 分钟一次（Android 允许的最短间隔），打开 App、重开机也会马上做一次。
 * 已经排好的闹钟不靠这个：就算 15 分钟内没网络，时间到照样响。
 */
public class SyncWorker extends Worker {
    public SyncWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    private static Constraints net() { return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(); }

    static void runNow(Context c) {
        WorkManager.getInstance(c).enqueueUniqueWork("sync-now", ExistingWorkPolicy.REPLACE,
            new OneTimeWorkRequest.Builder(SyncWorker.class).setConstraints(net()).build());
    }
    static void schedulePeriodic(Context c) {
        WorkManager.getInstance(c).enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(SyncWorker.class, 15, TimeUnit.MINUTES).setConstraints(net()).build());
    }
    static void cancel(Context c) { WorkManager.getInstance(c).cancelUniqueWork("sync"); WorkManager.getInstance(c).cancelUniqueWork("sync-now"); }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        String base = ReminderStore.apiBase(c), token = ReminderStore.token(c);
        if (base.isEmpty() || token.isEmpty()) return Result.success();
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(base + "/api/push/upcoming").openConnection();
            h.setConnectTimeout(15000); h.setReadTimeout(20000);
            h.setRequestProperty("Authorization", "Bearer " + token);
            h.setRequestProperty("x-lang", ReminderStore.lang(c));
            h.setRequestProperty("x-client", "2");
            int code = h.getResponseCode();
            if (code == 401) { ReminderStore.clearLogin(c); ReminderScheduler.cancelAll(c); return Result.success(); } // 登出了
            if (code != 200) return Result.retry();
            InputStream in = h.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[8192]; int n;
            while ((n = in.read(b)) > 0) buf.write(b, 0, n);
            JSONArray items = new JSONObject(buf.toString(StandardCharsets.UTF_8.name())).getJSONArray("items");

            Set<String> old = ReminderStore.scheduled(c), now = new HashSet<>();
            long t = System.currentTimeMillis();
            for (int i = 0; i < items.length(); i++) {
                JSONObject x = items.getJSONObject(i);
                long at = x.getLong("at");
                if (at < t - 60_000) continue;
                String key = x.getString("key");
                // 同一个 key 再排一次会覆盖（标题、地点改了也会更新）
                ReminderScheduler.schedule(c, key, Math.max(at, t + 1000), x.optString("title"), x.optString("body"), x.optString("url"));
                now.add(key);
            }
            for (String k : old) if (!now.contains(k)) ReminderScheduler.cancel(c, k); // 删掉、改时间的活动
            ReminderStore.setScheduled(c, now);
            ReminderStore.setLastSync(c, t);
            return Result.success();
        } catch (Exception e) {
            return Result.retry();
        } finally {
            if (h != null) h.disconnect();
        }
    }
}
