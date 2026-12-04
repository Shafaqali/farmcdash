package com.farmcare.app;

import androidx.annotation.NonNull;
import androidx.work.*;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONObject;
import java.util.concurrent.TimeUnit;

/** Push contains only a wake signal. The existing private RPC authorizes every notice. */
public class CustomerMessagingService extends FirebaseMessagingService {
    static final String TAG = "customer-fcm-check";

    @Override public void onMessageReceived(@NonNull RemoteMessage message) {
        if (!"customer_updates".equals(message.getData().get("kind"))) return;
        String device = message.getData().get("device");
        synchronized (BackgroundNoticeStore.LOCK) {
            try {
                JSONObject config = BackgroundNoticeStore.load(this);
                if (config == null || !config.optBoolean("enabled") || !config.optString("device").equals(device)) return;
                OneTimeWorkRequest.Builder builder = new OneTimeWorkRequest.Builder(CustomerNoticeWorker.class)
                    .setInputData(new Data.Builder().putString("expectedDevice", device).build())
                    .addTag(TAG).setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS);
                if (android.os.Build.VERSION.SDK_INT >= 31)
                    builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
                WorkManager.getInstance(this).enqueueUniqueWork(TAG + ":" + device, ExistingWorkPolicy.APPEND_OR_REPLACE, builder.build());
            } catch (Exception ignored) { /* Periodic polling remains a fallback. */ }
        }
    }

    @Override public void onNewToken(@NonNull String token) {
        synchronized (BackgroundNoticeStore.LOCK) {
            try {
                JSONObject config = BackgroundNoticeStore.load(this);
                if (config != null && config.optBoolean("enabled")) BackgroundNoticesPlugin.enqueueCheck(this);
            } catch (Exception ignored) { }
        }
    }
}
