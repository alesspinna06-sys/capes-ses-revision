package fr.capes.ses.mobile;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import java.util.Calendar;

/** Rappel quotidien facultatif (Réglages › Rappel), relancé après un redémarrage du téléphone. */
public class ReminderReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "rappels";

    private static PendingIntent pending(Context ctx) {
        Intent i = new Intent(ctx, ReminderReceiver.class).setAction("fr.capes.ses.mobile.RAPPEL");
        return PendingIntent.getBroadcast(ctx, 77, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void schedule(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = pending(ctx);
        am.cancel(pi);
        SharedPreferences p = ctx.getSharedPreferences(StudyWidget.PREFS, Context.MODE_PRIVATE);
        if (!p.getBoolean("remind", false)) return;
        Calendar c = Calendar.getInstance();
        c.set(Calendar.HOUR_OF_DAY, p.getInt("hour", 19));
        c.set(Calendar.MINUTE, p.getInt("minute", 0));
        c.set(Calendar.SECOND, 0);
        if (c.getTimeInMillis() <= System.currentTimeMillis() + 30000) c.add(Calendar.DAY_OF_YEAR, 1);
        am.setInexactRepeating(AlarmManager.RTC_WAKEUP, c.getTimeInMillis(), AlarmManager.INTERVAL_DAY, pi);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) { schedule(ctx); return; }
        SharedPreferences p = ctx.getSharedPreferences(StudyWidget.PREFS, Context.MODE_PRIVATE);
        if (!p.getBoolean("remind", false)) return;
        // Déjà révisé aujourd'hui (l'app a posé "studied" à la date du jour) : pas de rappel
        String today = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.FRANCE).format(new java.util.Date());
        if (today.equals(p.getString("studied", ""))) return;
        int due = p.getInt("due", 0);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Rappel de révision", NotificationManager.IMPORTANCE_DEFAULT));
        }
        String text = due > 0 ? due + (due > 1 ? " cartes t'attendent" : " carte t'attend") + " — quelques minutes suffisent."
                              : "Un petit tour dans tes cours ? Quelques minutes suffisent.";
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_stat_cards)
         .setContentTitle("CAPES SES Révision")
         .setContentText(text)
         .setAutoCancel(true)
         .setContentIntent(StudyWidget.link(ctx, "capesses://open/review", 3));
        try { nm.notify(78, b.build()); } catch (SecurityException ignored) { }
    }
}
