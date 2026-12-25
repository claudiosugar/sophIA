package app.sophia;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Delivers local nap-window reminders scheduled by SophIA's sleep schedule. */
public class ReminderReceiver extends BroadcastReceiver {
    static final String CHANNEL_ID = "reminders";
    static final int NOTIFICATION_ID = 2;
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_BODY = "body";

    @Override
    public void onReceive(Context context, Intent intent) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Avisos de siesta",
                NotificationManager.IMPORTANCE_DEFAULT);
        nm.createNotificationChannel(channel);

        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        if (title == null) title = "Próxima siesta";
        if (body == null) body = "Se acerca la ventana ideal de sueño.";

        PendingIntent open = PendingIntent.getActivity(
                context,
                10,
                new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification n = new Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setAutoCancel(true)
                .build();

        nm.notify(NOTIFICATION_ID, n);
    }
}
