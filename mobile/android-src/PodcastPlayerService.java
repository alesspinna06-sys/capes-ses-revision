package fr.capes.ses.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * Lecture des podcasts par Android lui-même : continue écran éteint, et apparaît dans la Now Bar / l'écran verrouillé
 * et les commandes multimédias (session média + notification de lecture), comme Spotify.
 */
public class PodcastPlayerService extends Service {
    public interface Listener { void onState(boolean playing, long positionMs, long durationMs, boolean ended, String error); }

    static final String CHANNEL = "podcasts";
    static final int NOTIF_ID = 4721;
    static final String ACT_TOGGLE = "fr.capes.ses.mobile.TOGGLE";
    static final String ACT_BACK = "fr.capes.ses.mobile.BACK";
    static final String ACT_FWD = "fr.capes.ses.mobile.FWD";
    static final String ACT_STOP = "fr.capes.ses.mobile.STOP";

    static PodcastPlayerService instance;
    static Listener listener;
    // Ce que l'app demande de lire (posé par le plugin avant de démarrer le service)
    static String pendingUrl, pendingTitle, pendingArtist;
    static Bitmap pendingArt;
    static long pendingStartMs;
    static float pendingRate = 1f;
    static int pendingColor = 0xFF4F46E5;

    private MediaPlayer mp;
    private MediaSession session;
    private AudioManager am;
    private AudioFocusRequest focus;
    private String title = "Podcast", artist = "CAPES SES Révision";
    private Bitmap art;
    private int color = 0xFF4F46E5;
    private float rate = 1f;
    private boolean prepared = false, ended = false;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable tick = new Runnable() {
        @Override public void run() { emit(null); if (mp != null && isPlaying()) ui.postDelayed(this, 500); }
    };

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Lecture des podcasts", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        session = new MediaSession(this, "CapesPodcast");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { resume(); }
            @Override public void onPause() { pause(); }
            @Override public void onStop() { stopAll(); }
            @Override public void onSeekTo(long pos) { seek(pos); }
            @Override public void onFastForward() { skip(30000); }
            @Override public void onRewind() { skip(-15000); }
            @Override public void onSkipToNext() { skip(30000); }
            @Override public void onSkipToPrevious() { skip(-15000); }
        });
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (open != null) session.setSessionActivity(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent != null ? intent.getAction() : null;
        if (ACT_TOGGLE.equals(a)) { if (isPlaying()) pause(); else resume(); }
        else if (ACT_BACK.equals(a)) skip(-15000);
        else if (ACT_FWD.equals(a)) skip(30000);
        else if (ACT_STOP.equals(a)) stopAll();
        else if (pendingUrl != null) startNew();
        return START_NOT_STICKY;
    }

    // ---------- Lecture ----------

    private void startNew() {
        String url = pendingUrl; pendingUrl = null;
        title = pendingTitle != null ? pendingTitle : "Podcast";
        artist = pendingArtist != null ? pendingArtist : "CAPES SES Révision";
        art = pendingArt; color = pendingColor; rate = pendingRate;
        final long startAt = pendingStartMs;
        releasePlayer();
        prepared = false; ended = false;
        mp = new MediaPlayer();
        mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
        mp.setWakeMode(this, android.os.PowerManager.PARTIAL_WAKE_LOCK);
        try {
            if (url.startsWith("/")) mp.setDataSource(url);
            else mp.setDataSource(this, Uri.parse(url));
        } catch (Exception e) { fail("Fichier audio introuvable."); return; }
        mp.setOnPreparedListener(p -> {
            prepared = true;
            if (startAt > 0 && startAt < p.getDuration() - 5000) p.seekTo((int) startAt);
            updateMeta();
            resume();
        });
        mp.setOnCompletionListener(p -> { ended = true; setState(PlaybackState.STATE_PAUSED); notifyNow(false); emit(null); abandonFocus(); });
        mp.setOnErrorListener((p, w, x) -> { fail("Lecture impossible : le podcast n'est pas joignable."); return true; });
        setState(PlaybackState.STATE_BUFFERING);
        notifyNow(true);
        mp.prepareAsync();
    }

    boolean isPlaying() { try { return mp != null && prepared && mp.isPlaying(); } catch (Exception e) { return false; } }
    long position() { try { return mp != null && prepared ? mp.getCurrentPosition() : 0; } catch (Exception e) { return 0; } }
    long duration() { try { return mp != null && prepared ? mp.getDuration() : 0; } catch (Exception e) { return 0; } }

    private boolean requestFocus() {
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setOnAudioFocusChangeListener(ch -> { if (ch == AudioManager.AUDIOFOCUS_LOSS || ch == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) pause(); })
                .build();
            return am.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return am.requestAudioFocus(ch -> { if (ch < 0) pause(); }, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }
    private void abandonFocus() { if (Build.VERSION.SDK_INT >= 26 && focus != null) am.abandonAudioFocusRequest(focus); }

    void resume() {
        if (mp == null || !prepared) return;
        if (ended) { mp.seekTo(0); ended = false; }
        requestFocus();
        applyRate();
        mp.start();
        setState(PlaybackState.STATE_PLAYING);
        notifyNow(true);
        ui.removeCallbacks(tick); ui.post(tick);
    }
    void pause() {
        if (mp == null || !prepared) return;
        if (mp.isPlaying()) mp.pause();
        setState(PlaybackState.STATE_PAUSED);
        notifyNow(false);
        emit(null);
    }
    void seek(long ms) { if (mp == null || !prepared) return; ended = false; mp.seekTo((int) Math.max(0, Math.min(ms, duration()))); setState(isPlaying() ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED); emit(null); }
    void skip(long delta) { seek(position() + delta); }
    void setRate(float r) { rate = r; applyRate(); setState(isPlaying() ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED); }
    private void applyRate() {
        if (mp == null || !prepared || Build.VERSION.SDK_INT < 23) return;
        try {
            boolean was = mp.isPlaying();
            mp.setPlaybackParams(new PlaybackParams().setSpeed(rate));
            if (!was) mp.pause();
        } catch (Exception ignored) { }
    }
    void stopAll() {
        releasePlayer();
        abandonFocus();
        setState(PlaybackState.STATE_STOPPED);
        emit(null);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
        stopSelf();
    }
    private void fail(String msg) {
        releasePlayer();
        setState(PlaybackState.STATE_ERROR);
        emit(msg);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
        stopSelf();
    }
    private void releasePlayer() {
        ui.removeCallbacks(tick);
        if (mp != null) { try { mp.release(); } catch (Exception ignored) { } mp = null; }
        prepared = false;
    }

    // ---------- Session média et notification (Now Bar, écran verrouillé) ----------

    private void updateMeta() {
        MediaMetadata.Builder b = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, "CAPES SES Révision")
            .putLong(MediaMetadata.METADATA_KEY_DURATION, duration());
        if (art != null) { b.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art); b.putBitmap(MediaMetadata.METADATA_KEY_ART, art); }
        session.setMetadata(b.build());
    }

    private void setState(int st) {
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_REWIND | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP;
        session.setPlaybackState(new PlaybackState.Builder().setActions(actions)
            .setState(st, position(), st == PlaybackState.STATE_PLAYING ? rate : 0f).build());
    }

    private PendingIntent act(String a, int code) {
        Intent i = new Intent(this, PodcastPlayerService.class).setAction(a);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void notifyNow(boolean playing) {
        Notification.Builder nb = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        int small = getResources().getIdentifier("ic_stat_podcast", "drawable", getPackageName());
        if (small == 0) small = getApplicationInfo().icon;
        nb.setSmallIcon(small)
            .setContentTitle(title)
            .setContentText(artist)
            .setSubText("Podcast")
            .setColor(color)
            .setColorized(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(playing)
            .setDeleteIntent(act(ACT_STOP, 4))
            .setContentIntent(session.getController().getSessionActivity());
        if (art != null) nb.setLargeIcon(art);
        nb.addAction(new Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_rew), "Reculer de 15 s", act(ACT_BACK, 1)).build());
        nb.addAction(new Notification.Action.Builder(Icon.createWithResource(this, playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play), playing ? "Pause" : "Lecture", act(ACT_TOGGLE, 2)).build());
        nb.addAction(new Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_ff), "Avancer de 30 s", act(ACT_FWD, 3)).build());
        nb.setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        Notification n = nb.build();
        if (playing) {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTIF_ID, n);
        } else {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_DETACH); else stopForeground(false);
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(NOTIF_ID, n);
        }
    }

    private void emit(String error) {
        if (listener != null) listener.onState(isPlaying(), position(), duration(), ended, error);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (!isPlaying()) stopAll();
    }

    @Override
    public void onDestroy() {
        releasePlayer();
        abandonFocus();
        if (session != null) session.release();
        instance = null;
        super.onDestroy();
    }
}
