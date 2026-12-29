package com.thelegend.calendar;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RemindersPlugin.class);
        super.onCreate(savedInstanceState);
        openFromNotification(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openFromNotification(intent);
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
