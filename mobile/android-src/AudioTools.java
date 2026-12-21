package fr.capes.ses.mobile;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Outils audio sans dépendance : silences d'un fichier (sous-titres), WAV → AAC (m4a), voix Azure → WAV. */
final class AudioTools {
    private AudioTools() { }

    /**
     * Décode le fichier (MP3, m4a, WAV…) et renvoie les silences : [début, fin, début, fin…] en secondes,
     * suivis de la durée totale en dernière position.
     */
    static double[] silences(String path, int minMs) throws IOException {
        final int winMs = 20;
        MediaExtractor ex = new MediaExtractor();
        ex.setDataSource(path);
        int track = -1;
        MediaFormat fmt = null;
        for (int i = 0; i < ex.getTrackCount(); i++) {
            MediaFormat f = ex.getTrackFormat(i);
            String mime = f.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) { track = i; fmt = f; break; }
        }
        if (track < 0) { ex.release(); throw new IOException("aucune piste audio"); }
        ex.selectTrack(track);
        MediaCodec dec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME));
        dec.configure(fmt, null, null, 0);
        dec.start();
        int rate = fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 44100;
        int ch = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 1;
        List<Float> energy = new ArrayList<>();
        double acc = 0; int n = 0; int perWin = Math.max(1, rate * winMs / 1000);
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean inDone = false, outDone = false;
        try {
            while (!outDone) {
                if (!inDone) {
                    int ib = dec.dequeueInputBuffer(10000);
                    if (ib >= 0) {
                        ByteBuffer buf = dec.getInputBuffer(ib);
                        int size = buf == null ? -1 : ex.readSampleData(buf, 0);
                        if (size < 0) { dec.queueInputBuffer(ib, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inDone = true; }
                        else { dec.queueInputBuffer(ib, 0, size, ex.getSampleTime(), 0); ex.advance(); }
                    }
                }
                int ob = dec.dequeueOutputBuffer(info, 10000);
                if (ob == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat of = dec.getOutputFormat();
                    if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) rate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) ch = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    perWin = Math.max(1, rate * winMs / 1000);
                } else if (ob >= 0) {
                    ByteBuffer out = dec.getOutputBuffer(ob);
                    if (out != null && info.size > 0) {
                        out.position(info.offset); out.limit(info.offset + info.size);
                        java.nio.ShortBuffer s = out.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer();
                        int frames = s.remaining() / Math.max(1, ch);
                        for (int f = 0; f < frames; f++) {
                            double v = 0;
                            for (int c = 0; c < ch; c++) v += s.get(f * ch + c);
                            v /= ch;
                            acc += v * v;
                            if (++n >= perWin) { energy.add((float) Math.sqrt(acc / n)); acc = 0; n = 0; }
                        }
                    }
                    dec.releaseOutputBuffer(ob, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outDone = true;
                }
            }
        } finally {
            try { dec.stop(); } catch (Exception ignored) { }
            dec.release();
            ex.release();
        }
        int W = energy.size();
        if (W == 0) return new double[] { 0 };
        // Seuil adaptatif en dB : entre le bruit de fond (10e centile) et la voix (90e centile)
        double[] db = new double[W];
        for (int i = 0; i < W; i++) db[i] = 20 * Math.log10(Math.max(1, energy.get(i)));
        double[] sorted = db.clone();
        Arrays.sort(sorted);
        double floor = sorted[(int) (W * 0.10)], voice = sorted[Math.min(W - 1, (int) (W * 0.90))];
        double thr = floor + 0.35 * Math.max(6, voice - floor);
        List<Double> outList = new ArrayList<>();
        int start = -1, minWin = Math.max(1, minMs / winMs);
        for (int i = 0; i <= W; i++) {
            boolean quiet = i < W && db[i] < thr;
            if (quiet && start < 0) start = i;
            if (!quiet && start >= 0) {
                if (i - start >= minWin) { outList.add(start * winMs / 1000.0); outList.add(i * winMs / 1000.0); }
                start = -1;
            }
        }
        double[] res = new double[outList.size() + 1];
        for (int i = 0; i < outList.size(); i++) res[i] = outList.get(i);
        res[outList.size()] = W * winMs / 1000.0;
        return res;
    }

    /** WAV PCM 16 bits → AAC dans un .m4a (≈ 10 fois plus léger). Renvoie false si l'appareil ne sait pas faire. */
    static boolean wavToM4a(File wav, File m4a) {
        MediaCodec enc = null; MediaMuxer mux = null;
        boolean ok = false;
        try (RandomAccessFile in = new RandomAccessFile(wav, "r")) {
            byte[] h = new byte[44];
            in.readFully(h);
            int ch = (h[22] & 0xff) | ((h[23] & 0xff) << 8);
            int rate = (h[24] & 0xff) | ((h[25] & 0xff) << 8) | ((h[26] & 0xff) << 16) | ((h[27] & 0xff) << 24);
            int bits = (h[34] & 0xff) | ((h[35] & 0xff) << 8);
            if (bits != 16 || ch < 1 || ch > 2 || rate < 8000) return false;
            MediaFormat f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, rate, ch);
            f.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            f.setInteger(MediaFormat.KEY_BIT_RATE, ch == 1 ? 64000 : 96000);
            f.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);
            enc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
            enc.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            enc.start();
            mux = new MediaMuxer(m4a.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int trackIdx = -1; boolean started = false;
            long dataLen = in.length() - 44, read = 0;
            int frameBytes = 2 * ch;
            byte[] chunk = new byte[8192 - (8192 % frameBytes)];
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inDone = false, outDone = false;
            while (!outDone) {
                if (!inDone) {
                    int ib = enc.dequeueInputBuffer(10000);
                    if (ib >= 0) {
                        ByteBuffer buf = enc.getInputBuffer(ib);
                        int want = (int) Math.min(Math.min(chunk.length, buf.capacity() - (buf.capacity() % frameBytes)), dataLen - read);
                        long pts = (read / frameBytes) * 1000000L / rate;
                        if (want <= 0) { enc.queueInputBuffer(ib, 0, 0, pts, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inDone = true; }
                        else {
                            in.readFully(chunk, 0, want);
                            buf.clear(); buf.put(chunk, 0, want);
                            enc.queueInputBuffer(ib, 0, want, pts, 0);
                            read += want;
                        }
                    }
                }
                int ob = enc.dequeueOutputBuffer(info, 10000);
                if (ob == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    trackIdx = mux.addTrack(enc.getOutputFormat());
                    mux.start(); started = true;
                } else if (ob >= 0) {
                    ByteBuffer out = enc.getOutputBuffer(ob);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) info.size = 0;
                    if (info.size > 0 && started && out != null) {
                        out.position(info.offset); out.limit(info.offset + info.size);
                        mux.writeSampleData(trackIdx, out, info);
                    }
                    enc.releaseOutputBuffer(ob, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outDone = true;
                }
            }
            ok = started && m4a.length() > 1000;
        } catch (Exception e) {
            ok = false;
        } finally {
            try { if (enc != null) { enc.stop(); enc.release(); } } catch (Exception ignored) { }
            try { if (mux != null) { mux.stop(); mux.release(); } } catch (Exception ignored) { }
            if (!ok) m4a.delete();
        }
        return ok;
    }

    private static String esc(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;");
    }

    /** Une réplique lue par une voix Azure → WAV 24 kHz 16 bits mono (même format pour toutes les répliques). */
    static void azureToWav(String region, String key, String voice, String text, File out) throws IOException {
        String lang = voice.length() >= 5 ? voice.substring(0, 5) : "fr-FR";
        boolean multi = voice.toLowerCase().contains("multilingual");
        String body = "<speak version=\"1.0\" xmlns=\"http://www.w3.org/2001/10/synthesis\" xml:lang=\"" + (multi ? "fr-FR" : esc(lang)) + "\">"
            + "<voice name=\"" + esc(voice) + "\">" + (multi ? "<lang xml:lang=\"fr-FR\">" : "") + esc(text) + (multi ? "</lang>" : "") + "</voice></speak>";
        IOException last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            HttpURLConnection con = (HttpURLConnection) new URL("https://" + region + ".tts.speech.microsoft.com/cognitiveservices/v1").openConnection();
            try {
                con.setRequestMethod("POST");
                con.setConnectTimeout(15000);
                con.setReadTimeout(60000);
                con.setDoOutput(true);
                con.setRequestProperty("Ocp-Apim-Subscription-Key", key);
                con.setRequestProperty("Content-Type", "application/ssml+xml");
                con.setRequestProperty("X-Microsoft-OutputFormat", "riff-24khz-16bit-mono-pcm");
                con.setRequestProperty("User-Agent", "CAPES-SES-Mobile");
                try (OutputStream os = con.getOutputStream()) { os.write(body.getBytes("UTF-8")); }
                int code = con.getResponseCode();
                if (code == 200) {
                    try (InputStream in = con.getInputStream(); FileOutputStream os = new FileOutputStream(out)) {
                        byte[] b = new byte[65536]; int r;
                        while ((r = in.read(b)) > 0) os.write(b, 0, r);
                    }
                    return;
                }
                if (code == 401 || code == 403) throw new IOException("Clé Azure refusée (vérifie la clé et la région dans Réglages).");
                if (code == 400) throw new IOException("Voix Azure introuvable dans cette région.");
                if (code == 429 || code >= 500) { last = new IOException(code == 429 ? "Quota Azure atteint pour le moment." : "Azure ne répond pas (" + code + ")."); }
                else throw new IOException("Azure a répondu " + code + ".");
            } finally { con.disconnect(); }
            try { Thread.sleep(1500L * (attempt + 1)); } catch (InterruptedException ignored) { }
        }
        throw last != null ? last : new IOException("Azure ne répond pas.");
    }
}
