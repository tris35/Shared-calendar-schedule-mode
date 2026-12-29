package com.thelegend.calendar;

import android.content.Intent;
import android.os.Bundle;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private long lastBack = 0;
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RemindersPlugin.class);
        super.onCreate(savedInstanceState);
        openFromNotification(getIntent());
        // 手机的返回键：先让网页关最上面的视窗；没有视窗可以关 → 2 秒内再按一次才离开（App 放到后面，提醒照样会响）
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() == null) { leaveOrWarn(); return; }
                getBridge().getWebView().evaluateJavascript(
                    "(window.appBack && window.appBack()) ? 'closed' : 'none'",
                    (v) -> { if (v == null || !v.contains("closed")) leaveOrWarn(); });
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openFromNotification(intent);
    }

    private void leaveOrWarn() {
        long now = System.currentTimeMillis();
        if (now - lastBack < 2000) { lastBack = 0; moveTaskToBack(true); return; }
        lastBack = now;
        boolean zh = ReminderStore.lang(this).startsWith("zh");
        Toast.makeText(this, zh ? "再按一次返回键离开" : "Press back again to exit", Toast.LENGTH_SHORT).show();
    }

    // 按通知打开 → 直接到那个活动
    private void openFromNotification(Intent intent) {
        if (intent == null) return;
        String url = intent.getStringExtra(ReminderReceiver.EXTRA_URL);
        if (url == null || !url.startsWith("https://")) return;
        intent.removeExtra(ReminderReceiver.EXTRA_URL);
        if (getBridge() != null) getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(url));
    }
}
