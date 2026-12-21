package fr.capes.ses.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

/** Widget d'accueil : cartes du jour, série, « Continuer la lecture ». Données posées par l'app (setWidget). */
public class StudyWidget extends AppWidgetProvider {
    static final String PREFS = "capes_widget";

    static PendingIntent link(Context ctx, String url, int req) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.setPackage(ctx.getPackageName());
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static RemoteViews views(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int due = p.getInt("due", 0), streak = p.getInt("streak", 0);
        String course = p.getString("course", ""), courseId = p.getString("courseId", ""), part = p.getString("part", "");
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_study);
        v.setTextViewText(R.id.w_due, String.valueOf(due));
        v.setTextViewText(R.id.w_due_label, due == 0 ? "carte à revoir — tout est à jour" : due == 1 ? "carte à revoir" : "cartes à revoir");
        v.setTextViewText(R.id.w_streak, streak > 0 ? "🔥 " + streak + (streak > 1 ? " jours" : " jour") : "");
        v.setOnClickPendingIntent(R.id.w_review, link(ctx, "capesses://open/review", 1));
        v.setOnClickPendingIntent(R.id.w_root, link(ctx, "capesses://open/home", 0));
        if (course != null && !course.isEmpty()) {
            v.setViewVisibility(R.id.w_continue, View.VISIBLE);
            v.setTextViewText(R.id.w_course, course);
            v.setTextViewText(R.id.w_part, part == null || part.isEmpty() ? "Continuer la lecture" : "Continuer · " + part);
            v.setOnClickPendingIntent(R.id.w_continue, link(ctx, "capesses://open/course?id=" + Uri.encode(courseId), 2));
        } else {
            v.setViewVisibility(R.id.w_continue, View.GONE);
        }
        return v;
    }

    static void refreshAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, StudyWidget.class));
        if (ids != null && ids.length > 0) m.updateAppWidget(ids, views(ctx));
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, views(ctx));
    }
}
