package fr.capes.ses.mobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Podcasts fabriqués sur le téléphone :
 * - voix du téléphone (TextToSpeech) enregistrées en WAV, réplique par réplique ;
 * - assemblage en un seul fichier, rangé dans Musique/CAPES SES (visible dans les lecteurs de musique et de podcasts) ;
 * - téléchargement des podcasts du PC dans le même dossier ;
 * - ouverture dans le lecteur multimédia du téléphone.
 */
@CapacitorPlugin(name = "PodcastAudio")
public class PodcastAudioPlugin extends Plugin {
    private static final String FOLDER = "CAPES SES";
    private TextToSpeech tts;
    private volatile int ttsState = 0; // 0 = pas démarré, 1 = démarrage, 2 = prêt, 3 = indisponible
    private final List<Object[]> waiting = new ArrayList<>();
    private final Map<String, PluginCall> pending = new ConcurrentHashMap<>();
    private final Map<String, String> pendingPath = new ConcurrentHashMap<>();
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    // ---------- Voix du téléphone ----------

    private void withTts(PluginCall call, Runnable r) {
        if (ttsState == 2) { r.run(); return; }
        if (ttsState == 3) { call.reject("Aucune voix n'est installée sur ce téléphone (Réglages Android › Synthèse vocale)."); return; }
        synchronized (waiting) { waiting.add(new Object[] { call, r }); }
        if (ttsState != 0) return;
        ttsState = 1;
        tts = new TextToSpeech(getContext(), status -> {
            List<Object[]> list;
            synchronized (waiting) { list = new ArrayList<>(waiting); waiting.clear(); }
            if (status != TextToSpeech.SUCCESS) {
                ttsState = 3;
                for (Object[] w : list) ((PluginCall) w[0]).reject("La synthèse vocale du téléphone n'a pas pu démarrer.");
                return;
            }
            tts.setLanguage(Locale.FRANCE);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { }
                @Override public void onDone(String id) {
                    PluginCall c = pending.remove(id);
                    String path = pendingPath.remove(id);
                    if (c == null) return;
                    JSObject o = new JSObject();
                    o.put("path", path);
                    o.put("bytes", path == null ? 0 : new File(path).length());
                    c.resolve(o);
                }
                @Override public void onError(String id) {
                    PluginCall c = pending.remove(id);
                    pendingPath.remove(id);
                    if (c != null) c.reject("La voix du téléphone n'a pas pu lire ce passage.");
                }
                @Override public void onError(String id, int code) { onError(id); }
            });
            ttsState = 2;
            for (Object[] w : list) ((Runnable) w[1]).run();
        });
    }

    private void applyVoice(PluginCall call) {
        String name = call.getString("voice", "");
        if (name != null && !name.isEmpty() && tts.getVoices() != null) {
            for (Voice v : tts.getVoices()) {
                if (v.getName().equals(name)) { tts.setVoice(v); break; }
            }
        } else {
            tts.setLanguage(Locale.FRANCE);
        }
        tts.setSpeechRate(call.getFloat("rate", 1.0f));
        tts.setPitch(call.getFloat("pitch", 1.0f));
    }

    @PluginMethod
    public void voices(PluginCall call) {
        withTts(call, () -> {
            JSArray arr = new JSArray();
            if (tts.getVoices() != null) {
                for (Voice v : tts.getVoices()) {
                    if (!"fra".equals(v.getLocale().getISO3Language()) && !"fr".equals(v.getLocale().getLanguage())) continue;
                    if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                    JSObject o = new JSObject();
                    o.put("name", v.getName());
                    o.put("locale", v.getLocale().toLanguageTag());
                    o.put("network", v.isNetworkConnectionRequired());
                    o.put("quality", v.getQuality());
                    arr.put(o);
                }
            }
            JSObject res = new JSObject();
            res.put("voices", arr);
            res.put("maxLength", TextToSpeech.getMaxSpeechInputLength());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void say(PluginCall call) {
        withTts(call, () -> {
            applyVoice(call);
            tts.speak(call.getString("text", ""), TextToSpeech.QUEUE_FLUSH, null, "say");
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (tts != null) tts.stop();
        call.resolve();
    }

    /** Une réplique → un fichier WAV dans le cache. */
    @PluginMethod
    public void toFile(PluginCall call) {
        String text = call.getString("text", "");
        String name = call.getString("name", "part");
        withTts(call, () -> {
            applyVoice(call);
            File dir = new File(getContext().getCacheDir(), "tts");
            if (!dir.exists()) dir.mkdirs();
            File out = new File(dir, name.replaceAll("[^\\w-]", "_") + ".wav");
            String id = "u" + System.nanoTime();
            pending.put(id, call);
            pendingPath.put(id, out.getAbsolutePath());
            Bundle params = new Bundle();
            params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, id);
            int r = tts.synthesizeToFile(text, params, out, id);
            if (r != TextToSpeech.SUCCESS) {
                pending.remove(id);
                pendingPath.remove(id);
                call.reject("La voix du téléphone a refusé ce passage.");
            }
        });
    }

    // ---------- Assemblage des répliques ----------

    private static int le16(byte[] b, int o) { return (b[o] & 0xff) | ((b[o + 1] & 0xff) << 8); }
    private static int le32(byte[] b, int o) { return (b[o] & 0xff) | ((b[o + 1] & 0xff) << 8) | ((b[o + 2] & 0xff) << 16) | ((b[o + 3] & 0xff) << 24); }
    private static void put16(byte[] b, int o, int v) { b[o] = (byte) v; b[o + 1] = (byte) (v >> 8); }
    private static void put32(byte[] b, int o, int v) { b[o] = (byte) v; b[o + 1] = (byte) (v >> 8); b[o + 2] = (byte) (v >> 16); b[o + 3] = (byte) (v >> 24); }

    /** Lit un WAV : renvoie {format (16 octets fmt), données PCM}. */
    private static Object[] readWav(File f) throws IOException {
        byte[] all = new byte[(int) f.length()];
        try (FileInputStream in = new FileInputStream(f)) {
            int off = 0, n;
            while (off < all.length && (n = in.read(all, off, all.length - off)) > 0) off += n;
        }
        if (all.length < 12 || all[0] != 'R' || all[8] != 'W') throw new IOException("Fichier audio illisible");
        byte[] fmt = null; int dataOff = -1, dataLen = 0, p = 12;
        while (p + 8 <= all.length) {
            String id = new String(all, p, 4, "US-ASCII");
            int len = le32(all, p + 4);
            if (len < 0 || p + 8 + len > all.length) len = all.length - p - 8;
            if (id.equals("fmt ")) { fmt = new byte[16]; System.arraycopy(all, p + 8, fmt, 0, 16); }
            else if (id.equals("data")) { dataOff = p + 8; dataLen = len; break; }
            p += 8 + len + (len & 1);
        }
        if (fmt == null || dataOff < 0) throw new IOException("Fichier audio incomplet");
        byte[] data = new byte[dataLen];
        System.arraycopy(all, dataOff, data, 0, dataLen);
        return new Object[] { fmt, data };
    }

    private File musicDir() {
        File dir = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_MUSIC), FOLDER);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    @PluginMethod
    public void build(PluginCall call) {
        JSArray files = call.getArray("files", new JSArray());
        int pauseMs = call.getInt("pauseMs", 450);
        String fileName = call.getString("fileName", "podcast").replaceAll("[\\\\/:*?\"<>|]", " ").trim();
        String title = call.getString("title", fileName);
        io.execute(() -> {
            try {
                File out = new File(musicDir(), fileName + ".wav");
                byte[] fmt = null;
                long total = 0;
                JSArray marks = new JSArray(); // début de chaque partie, en secondes (sous-titres)
                try (FileOutputStream os = new FileOutputStream(out)) {
                    os.write(new byte[44]);
                    for (int i = 0; i < files.length(); i++) {
                        File f = new File(files.getString(i));
                        if (!f.exists() || f.length() < 50) continue;
                        Object[] w = readWav(f);
                        byte[] ff = (byte[]) w[0];
                        if (fmt == null) fmt = ff;
                        else if (le32(ff, 4) != le32(fmt, 4) || le16(ff, 2) != le16(fmt, 2)) continue; // autre format : ignoré
                        byte[] data = (byte[]) w[1];
                        marks.put(i);
                        marks.put(total / (double) Math.max(1, le32(fmt, 8)));
                        os.write(data);
                        total += data.length;
                        int bytesPerSec = le32(fmt, 8);
                        int silence = (int) ((long) bytesPerSec * pauseMs / 1000);
                        silence -= silence % Math.max(1, le16(fmt, 12));
                        os.write(new byte[silence]);
                        total += silence;
                        f.delete();
                        JSObject prog = new JSObject();
                        prog.put("done", i + 1);
                        prog.put("total", files.length());
                        notifyListeners("build", prog);
                    }
                }
                if (fmt == null) { out.delete(); call.reject("Aucune partie audio n'a été produite."); return; }
                byte[] h = new byte[44];
                h[0] = 'R'; h[1] = 'I'; h[2] = 'F'; h[3] = 'F'; put32(h, 4, (int) (36 + total));
                h[8] = 'W'; h[9] = 'A'; h[10] = 'V'; h[11] = 'E';
                h[12] = 'f'; h[13] = 'm'; h[14] = 't'; h[15] = ' '; put32(h, 16, 16);
                System.arraycopy(fmt, 0, h, 20, 16);
                put16(h, 20, 1);
                h[36] = 'd'; h[37] = 'a'; h[38] = 't'; h[39] = 'a'; put32(h, 40, (int) total);
                try (RandomAccessFile raf = new RandomAccessFile(out, "rw")) { raf.seek(0); raf.write(h); }
                double seconds = total / (double) Math.max(1, le32(fmt, 8));
                JSObject res;
                File m4a = new File(musicDir(), fileName + ".m4a");
                if (call.getBoolean("aac", true) && AudioTools.wavToM4a(out, m4a)) {
                    out.delete();
                    res = publish(m4a, "audio/mp4", title);
                } else {
                    res = publish(out, "audio/x-wav", title);
                }
                res.put("seconds", seconds);
                res.put("marks", marks);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Assemblage du podcast impossible : " + e.getMessage());
            }
        });
    }

    // ---------- Sous-titres des podcasts du PC : silences entre les répliques ----------

    @PluginMethod
    public void analyze(PluginCall call) {
        String path = call.getString("path", "");
        int minMs = call.getInt("minMs", 160);
        io.execute(() -> {
            try {
                double[] r = AudioTools.silences(path, minMs);
                JSArray sil = new JSArray();
                for (int i = 0; i + 1 < r.length - 1; i += 2) { sil.put(r[i]); sil.put(r[i + 1]); }
                JSObject o = new JSObject();
                o.put("silences", sil);
                o.put("duration", r[r.length - 1]);
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Analyse impossible : " + e.getMessage());
            }
        });
    }

    // ---------- Voix Azure (clé gardée sur le téléphone) ----------

    @PluginMethod
    public void azureToFile(PluginCall call) {
        String key = call.getString("key", "");
        String region = call.getString("region", "westeurope");
        String voice = call.getString("voice", "fr-FR-DeniseNeural");
        String text = call.getString("text", "");
        String name = call.getString("name", "part");
        io.execute(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "tts");
                if (!dir.exists()) dir.mkdirs();
                File out = new File(dir, name.replaceAll("[^\\w-]", "_") + ".wav");
                AudioTools.azureToWav(region.replaceAll("[^a-z0-9]", ""), key, voice, text, out);
                JSObject o = new JSObject();
                o.put("path", out.getAbsolutePath());
                o.put("bytes", out.length());
                call.resolve(o);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    // ---------- Sauvegarde dans Téléchargements ----------

    /** Écrit un texte (sauvegarde JSON) dans Téléchargements/CAPES SES. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name", "sauvegarde.json").replaceAll("[\\\\/:*?\"<>|]", " ").trim();
        String data = call.getString("data", "");
        String mime = call.getString("mime", "application/json");
        io.execute(() -> {
            try {
                byte[] bytes = data.getBytes("UTF-8");
                String where, uri = "";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver cr = getContext().getContentResolver();
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER);
                    Uri item = cr.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
                    if (item == null) throw new IOException("Téléchargements inaccessible");
                    try (OutputStream os = cr.openOutputStream(item)) { os.write(bytes); }
                    uri = item.toString();
                    where = "Téléchargements › " + FOLDER;
                } else {
                    File dir = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), FOLDER);
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, name);
                    try (FileOutputStream os = new FileOutputStream(f)) { os.write(bytes); }
                    where = f.getAbsolutePath();
                }
                JSObject o = new JSObject();
                o.put("where", where);
                o.put("uri", uri);
                o.put("bytes", bytes.length);
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Enregistrement impossible : " + e.getMessage());
            }
        });
    }

    // ---------- Mise à jour de l'app en un geste ----------

    @PluginMethod
    public void installApk(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://")) { call.reject("Adresse de mise à jour invalide."); return; }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent s = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(s);
            } catch (Exception ignored) { }
            call.reject("PERMISSION: autorise « Installer des applis inconnues » pour CAPES SES, puis appuie de nouveau sur Mettre à jour.");
            return;
        }
        io.execute(() -> {
            HttpURLConnection con = null;
            try {
                File dir = new File(getContext().getCacheDir(), "maj");
                if (!dir.exists()) dir.mkdirs();
                for (File old : dir.listFiles()) old.delete();
                File out = new File(dir, "CAPES-SES-Mobile.apk");
                String u = url;
                for (int hop = 0; hop < 6; hop++) { // GitHub redirige vers son stockage
                    con = (HttpURLConnection) new URL(u).openConnection();
                    con.setInstanceFollowRedirects(false);
                    con.setConnectTimeout(15000);
                    con.setReadTimeout(60000);
                    int code = con.getResponseCode();
                    if (code >= 300 && code < 400) { u = con.getHeaderField("Location"); con.disconnect(); con = null; continue; }
                    if (code != 200) throw new IOException("GitHub a répondu " + code);
                    break;
                }
                if (con == null) throw new IOException("trop de redirections");
                long len = con.getContentLengthLong(), done = 0, last = 0;
                try (InputStream in = con.getInputStream(); FileOutputStream os = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n); done += n;
                        if (done - last > 524288) { last = done; JSObject p = new JSObject(); p.put("done", done); p.put("total", len); notifyListeners("apk", p); }
                    }
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                call.reject("Téléchargement de la mise à jour impossible : " + e.getMessage());
            } finally {
                if (con != null) con.disconnect();
            }
        });
    }

    // ---------- Widget d'accueil et rappel quotidien ----------

    @PluginMethod
    public void setWidget(PluginCall call) {
        android.content.SharedPreferences.Editor e = getContext().getSharedPreferences(StudyWidget.PREFS, android.content.Context.MODE_PRIVATE).edit();
        e.putInt("due", call.getInt("due", 0));
        e.putInt("streak", call.getInt("streak", 0));
        e.putString("course", call.getString("course", ""));
        e.putString("courseId", call.getString("courseId", ""));
        e.putString("part", call.getString("part", ""));
        e.putString("studied", call.getString("studied", ""));
        e.putLong("at", System.currentTimeMillis());
        e.apply();
        StudyWidget.refreshAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void setReminder(PluginCall call) {
        boolean on = call.getBoolean("enabled", false);
        android.content.SharedPreferences.Editor e = getContext().getSharedPreferences(StudyWidget.PREFS, android.content.Context.MODE_PRIVATE).edit();
        e.putBoolean("remind", on);
        e.putInt("hour", call.getInt("hour", 19));
        e.putInt("minute", call.getInt("minute", 0));
        e.apply();
        ReminderReceiver.schedule(getContext());
        if (on && Build.VERSION.SDK_INT >= 33
            && getContext().checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
            && getActivity() != null) {
            getActivity().requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 4711);
        }
        call.resolve();
    }

    // ---------- Rangement dans Musique ----------

    /** Copie le fichier dans Musique/CAPES SES (lecteurs du téléphone) ; renvoie le chemin interne et l'adresse publique. */
    private JSObject publish(File file, String mime, String title) throws IOException {
        JSObject res = new JSObject();
        res.put("path", file.getAbsolutePath());
        res.put("bytes", file.length());
        String uri;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver cr = getContext().getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Audio.Media.DISPLAY_NAME, file.getName());
            v.put(MediaStore.Audio.Media.MIME_TYPE, mime);
            v.put(MediaStore.Audio.Media.TITLE, title);
            v.put(MediaStore.Audio.Media.ALBUM, "CAPES SES Révision");
            v.put(MediaStore.Audio.Media.ARTIST, "CAPES SES Révision");
            v.put(MediaStore.Audio.Media.IS_PODCAST, 1);
            v.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/" + FOLDER);
            v.put(MediaStore.Audio.Media.IS_PENDING, 1);
            Uri item = cr.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
            if (item == null) throw new IOException("Le dossier Musique n'est pas accessible");
            try (OutputStream os = cr.openOutputStream(item); InputStream in = new FileInputStream(file)) {
                byte[] buf = new byte[65536]; int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Audio.Media.IS_PENDING, 0);
            cr.update(item, done, null, null);
            uri = item.toString();
        } else {
            MediaScannerConnection.scanFile(getContext(), new String[] { file.getAbsolutePath() }, new String[] { mime }, null);
            uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file).toString();
        }
        res.put("uri", uri);
        res.put("mime", mime);
        return res;
    }

    /** Podcast du PC → téléphone (écoute sans le PC, et dans les lecteurs du téléphone). */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String fileName = call.getString("fileName", "podcast").replaceAll("[\\\\/:*?\"<>|]", " ").trim();
        String title = call.getString("title", fileName);
        io.execute(() -> {
            HttpURLConnection con = null;
            try {
                con = (HttpURLConnection) new URL(url).openConnection();
                con.setConnectTimeout(10000);
                con.setReadTimeout(60000);
                if (con.getResponseCode() != 200) { call.reject("Le PC a répondu " + con.getResponseCode() + "."); return; }
                long len = con.getContentLengthLong();
                File out = new File(musicDir(), fileName + ".mp3");
                long done = 0; long last = 0;
                try (InputStream in = con.getInputStream(); FileOutputStream os = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n); done += n;
                        if (done - last > 262144) {
                            last = done;
                            JSObject p = new JSObject(); p.put("done", done); p.put("total", len);
                            notifyListeners("download", p);
                        }
                    }
                }
                call.resolve(publish(out, "audio/mpeg", title));
            } catch (Exception e) {
                call.reject("Téléchargement impossible : le PC doit être allumé et joignable (" + e.getMessage() + ").");
            } finally {
                if (con != null) con.disconnect();
            }
        });
    }

    /** Ouvre le fichier dans le lecteur multimédia du téléphone. */
    @PluginMethod
    public void open(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(Uri.parse(call.getString("uri", "")), call.getString("mime", "audio/*"));
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(i, "Écouter avec…").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) {
            call.reject("Aucun lecteur audio trouvé sur le téléphone.");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String path = call.getString("path", "");
        String uri = call.getString("uri", "");
        try {
            if (path != null && !path.isEmpty()) new File(path).delete();
            if (uri != null && uri.startsWith("content://media")) getContext().getContentResolver().delete(Uri.parse(uri), null, null);
        } catch (Exception ignored) { }
        call.resolve();
    }

    // ---------- Lecteur natif (Now Bar, écran verrouillé, écran éteint) ----------

    @Override
    public void load() {
        PodcastPlayerService.listener = (playing, pos, dur, ended, error) -> {
            JSObject o = new JSObject();
            o.put("playing", playing);
            o.put("position", pos / 1000.0);
            o.put("duration", dur / 1000.0);
            o.put("ended", ended);
            if (error != null) o.put("error", error);
            notifyListeners("player", o);
        };
    }

    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) { call.reject("Rien à lire."); return; }
        if (url.startsWith("file://")) url = Uri.parse(url).getPath();
        PodcastPlayerService.pendingUrl = url;
        PodcastPlayerService.pendingTitle = call.getString("title", "Podcast");
        PodcastPlayerService.pendingArtist = call.getString("artist", "CAPES SES Révision");
        PodcastPlayerService.pendingStartMs = (long) (call.getDouble("start", 0.0) * 1000);
        PodcastPlayerService.pendingRate = call.getFloat("rate", 1.0f);
        PodcastPlayerService.pendingArt = bitmap(call.getString("art", ""));
        try { PodcastPlayerService.pendingColor = android.graphics.Color.parseColor(call.getString("color", "#4F46E5")); } catch (Exception ignored) { }
        if (PodcastPlayerService.instance != null) { PodcastPlayerService.instance.playPending(); call.resolve(); return; }
        Intent i = new Intent(getContext(), PodcastPlayerService.class);
        if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i); else getContext().startService(i);
        call.resolve();
    }

    private static android.graphics.Bitmap bitmap(String art) {
        if (art == null || !art.contains(",")) return null;
        try {
            byte[] b = android.util.Base64.decode(art.substring(art.indexOf(',') + 1), android.util.Base64.DEFAULT);
            return android.graphics.BitmapFactory.decodeByteArray(b, 0, b.length);
        } catch (Exception e) { return null; }
    }

    /** Épisode à enchaîner à la fin de celui en cours (url vide = aucun). */
    @PluginMethod
    public void setNext(PluginCall call) {
        String url = call.getString("url", "");
        if (url != null && url.startsWith("file://")) url = Uri.parse(url).getPath();
        PodcastPlayerService.nextTitle = call.getString("title", "Podcast");
        PodcastPlayerService.nextArtist = call.getString("artist", "CAPES SES Révision");
        PodcastPlayerService.nextStartMs = (long) (call.getDouble("start", 0.0) * 1000);
        PodcastPlayerService.nextArt = bitmap(call.getString("art", ""));
        PodcastPlayerService.nextUrl = url == null || url.isEmpty() ? null : url;
        call.resolve();
    }

    private PodcastPlayerService svc(PluginCall call) {
        PodcastPlayerService s = PodcastPlayerService.instance;
        if (s == null) call.resolve();
        return s;
    }

    @PluginMethod public void toggle(PluginCall call) { PodcastPlayerService s = svc(call); if (s == null) return; if (s.isPlaying()) s.pause(); else s.resume(); call.resolve(); }
    @PluginMethod public void pause(PluginCall call) { PodcastPlayerService s = svc(call); if (s == null) return; s.pause(); call.resolve(); }
    @PluginMethod public void resume(PluginCall call) { PodcastPlayerService s = svc(call); if (s == null) return; s.resume(); call.resolve(); }
    @PluginMethod public void seek(PluginCall call) { PodcastPlayerService s = svc(call); if (s == null) return; s.seek((long) (call.getDouble("seconds", 0.0) * 1000)); call.resolve(); }
    @PluginMethod public void setRate(PluginCall call) { PodcastPlayerService s = svc(call); if (s == null) return; s.setRate(call.getFloat("rate", 1.0f)); call.resolve(); }
    @PluginMethod public void setSleep(PluginCall call) { PodcastPlayerService s = svc(call); if (s == null) return; s.setSleep((long) (call.getDouble("seconds", 0.0) * 1000)); call.resolve(); }
    @PluginMethod public void close(PluginCall call) { PodcastPlayerService s = svc(call); if (s == null) return; s.stopAll(); call.resolve(); }
    @PluginMethod public void state(PluginCall call) {
        PodcastPlayerService s = PodcastPlayerService.instance;
        JSObject o = new JSObject();
        o.put("active", s != null);
        o.put("playing", s != null && s.isPlaying());
        o.put("position", s == null ? 0 : s.position() / 1000.0);
        o.put("duration", s == null ? 0 : s.duration() / 1000.0);
        call.resolve(o);
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) tts.shutdown();
        io.shutdown();
    }
}
