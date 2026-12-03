package com.darkweaver.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

// 👂 SEMPRE ESCUTANDO: fica ouvindo em segundo plano. Quando alguém fala "Dark ..." ou "Jarvis ...",
// manda o pedido pro bot pela ponte criptografada (mesma do app), fala a resposta e executa os comandos do celular.
public class DarkListenService extends Service {
    public static volatile boolean running = false;
    public static volatile String lastHeard = "";
    private static final String CH = "dark_escuta";
    private static final int NOTIF = 4201;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private SpeechRecognizer sr;
    private TextToSpeech tts;
    private boolean ttsOk = false, busy = false, awaiting = false, stopped = false;
    private long awaitingSince = 0;
    private String relay, cmdTopic, resTopic; private byte[] key; private String[] words; private boolean speak;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        SharedPreferences p = getSharedPreferences("dark", Context.MODE_PRIVATE);
        relay = p.getString("relay", "https://ntfy.sh").replaceAll("/+$", "");
        cmdTopic = p.getString("cmd", ""); resTopic = p.getString("res", "");
        key = Base64.decode(p.getString("key", ""), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        words = p.getString("palavras", "dark,jarvis").split(",");
        speak = p.getBoolean("falar", true);
        startAsForeground("👂 escutando: fala \"Dark\" ou \"Jarvis\"");
        tts = new TextToSpeech(this, s -> {
            ttsOk = s == TextToSpeech.SUCCESS;
            if (ttsOk) {
                tts.setLanguage(new Locale("pt", "BR"));
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { main.postDelayed(() -> { busy = false; listen(); }, 300); }
                    @Override public void onError(String id) { main.post(() -> { busy = false; listen(); }); }
                });
            }
        });
        main.postDelayed(this::listen, 800);
    }

    @Override public int onStartCommand(Intent i, int f, int id) { return START_STICKY; }

    @Override
    public void onDestroy() {
        stopped = true; running = false;
        main.removeCallbacksAndMessages(null);
        try { if (sr != null) sr.destroy(); } catch (Exception ignored) {}
        try { if (tts != null) tts.shutdown(); } catch (Exception ignored) {}
        net.shutdownNow();
        super.onDestroy();
    }

    private void startAsForeground(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CH, "Dark escutando", NotificationManager.IMPORTANCE_LOW));
        Notification n = buildNotif(text);
        if (Build.VERSION.SDK_INT >= 30) startForeground(NOTIF, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        else startForeground(NOTIF, n);
    }

    private Notification buildNotif(String text) {
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        return b.setContentTitle("Dark").setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
            .setSmallIcon(android.R.drawable.ic_btn_speak_now).setContentIntent(pi).setOngoing(true).build();
    }

    private void notifyText(String text) {
        ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(NOTIF, buildNotif(text));
    }

    // ---------- escutar (loop) ----------
    private void listen() {
        if (stopped || busy) return;
        try {
            if (sr == null) {
                sr = SpeechRecognizer.createSpeechRecognizer(this);
                sr.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle b) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float v) {}
                    @Override public void onBufferReceived(byte[] b) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onPartialResults(Bundle b) {}
                    @Override public void onEvent(int t, Bundle b) {}
                    @Override public void onError(int err) {
                        if (err == SpeechRecognizer.ERROR_RECOGNIZER_BUSY || err == SpeechRecognizer.ERROR_CLIENT) {
                            try { sr.destroy(); } catch (Exception ignored) {}
                            sr = null; main.postDelayed(DarkListenService.this::listen, 1200);
                        } else main.postDelayed(DarkListenService.this::listen, err == SpeechRecognizer.ERROR_NO_MATCH || err == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? 150 : 1500);
                    }
                    @Override public void onResults(Bundle b) {
                        ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        onHeard(r == null || r.isEmpty() ? "" : r.get(0));
                    }
                });
            }
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR");
            i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
            sr.startListening(i);
        } catch (Exception e) { main.postDelayed(this::listen, 2000); }
    }

    private void onHeard(String text) {
        lastHeard = text;
        String t = DarkActions.norm(text);
        if (awaiting && System.currentTimeMillis() - awaitingSince < 10000 && t.length() > 1) { awaiting = false; send(text); return; }
        awaiting = false;
        StringBuilder alt = new StringBuilder();
        for (String w : words) { String x = w.trim(); if (x.isEmpty()) continue; if (alt.length() > 0) alt.append("|"); alt.append(java.util.regex.Pattern.quote(x)); }
        java.util.regex.Matcher m = java.util.regex.Pattern
            .compile("(?:^|[^\\p{L}])(?:" + alt + ")(?![\\p{L}])[\\s,!.:;-]*(.*)$", java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE | java.util.regex.Pattern.DOTALL)
            .matcher(text);
        if (!m.find()) { main.post(this::listen); return; }
        String cmd = m.group(1).trim();
        if (cmd.replaceAll("[^\\p{L}\\p{N}]", "").length() < 2) {
            awaiting = true; awaitingSince = System.currentTimeMillis();
            say("fala");
            return;
        }
        send(cmd);
    }

    private void say(String text) {
        if (!speak || !ttsOk || text == null || text.isEmpty()) { busy = false; main.postDelayed(this::listen, 200); return; }
        busy = true;
        String clean = text.replaceAll("[\\p{So}\\p{Cn}*_`~>#]", "").replaceAll("<[@#:][^>]*>", "").replaceAll("https?://\\S+", "link");
        tts.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "dark" + System.currentTimeMillis());
    }

    // ---------- mandar pro bot e falar a resposta ----------
    private void send(String text) {
        busy = true;
        notifyText("🗣️ " + text);
        net.execute(() -> {
            String reply; JSONArray phone = null;
            try {
                JSONObject res = chat(text);
                if (res.optBoolean("ok")) {
                    JSONObject data = res.optJSONObject("data");
                    reply = data == null ? "…" : data.optString("reply", "…");
                    phone = data == null ? null : data.optJSONArray("phone");
                } else reply = "deu ruim: " + res.optString("error", "erro");
            } catch (Exception e) { reply = "não consegui falar com o bot agora"; }
            final String fr = reply; final JSONArray fp = phone;
            main.post(() -> {
                String extra = runPhone(fp);
                String full = extra == null ? fr : fr + ". " + extra;
                notifyText("💬 " + full);
                say(full);
            });
        });
    }

    private String runPhone(JSONArray list) {
        if (list == null) return null;
        String extra = null;
        for (int i = 0; i < list.length(); i++) {
            JSONObject a = list.optJSONObject(i); if (a == null) continue;
            try {
                switch (a.optString("tipo")) {
                    case "alarme": {
                        java.util.Calendar c = java.util.Calendar.getInstance(); c.setTimeInMillis(a.optLong("at", System.currentTimeMillis()));
                        DarkActions.setAlarm(this, c.get(java.util.Calendar.HOUR_OF_DAY), c.get(java.util.Calendar.MINUTE), a.optString("texto", "Dark"));
                        break;
                    }
                    case "abrir": if (DarkActions.openApp(this, a.optString("nome")) == null) extra = "não achei esse app"; break;
                    case "lanterna": DarkActions.torch(this, a.optBoolean("on", true)); break;
                    case "wol": { final String mac = a.optString("mac"); new Thread(() -> { try { DarkActions.wakeOnLan(this, mac); } catch (Exception ignored) {} }).start(); break; }
                    case "bateria": extra = "a bateria tá em " + DarkActions.batteryLevel(this) + " por cento" + (DarkActions.charging(this) ? ", carregando" : ""); break;
                }
            } catch (Exception e) { extra = "não consegui: " + e.getMessage(); }
        }
        return extra;
    }

    // Mesmo protocolo do app-ponte.js: AES-256-GCM (iv 12 bytes + tag no fim), AAD = nome do tópico.
    private byte[] seal(byte[] data, String aad) throws Exception {
        byte[] iv = new byte[12]; new SecureRandom().nextBytes(iv);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        c.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        byte[] ct = c.doFinal(data);
        byte[] out = new byte[12 + ct.length]; System.arraycopy(iv, 0, out, 0, 12); System.arraycopy(ct, 0, out, 12, ct.length);
        return out;
    }

    private JSONObject open(byte[] all, String aad) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, all, 0, 12));
        c.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return new JSONObject(new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8));
    }

    private static String b64u(byte[] b) { return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP); }
    private static byte[] unb64u(String s) { return Base64.decode(s, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP); }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toByteArray();
    }

    private JSONObject chat(String text) throws Exception {
        String id = b64u(new SecureRandom().generateSeed(9));
        JSONObject cmd = new JSONObject();
        cmd.put("id", id); cmd.put("op", "chat"); cmd.put("v", 1); cmd.put("ts", System.currentTimeMillis());
        JSONObject args = new JSONObject(); args.put("text", text); cmd.put("args", args);
        // 1) abre a escuta das respostas ANTES de mandar (não perde a resposta)
        long since = System.currentTimeMillis() / 1000 - 5;
        HttpURLConnection sub = (HttpURLConnection) new URL(relay + "/" + resTopic + "/json?since=" + since).openConnection();
        sub.setConnectTimeout(15000); sub.setReadTimeout(60000);
        BufferedReader rd = new BufferedReader(new InputStreamReader(sub.getInputStream(), StandardCharsets.UTF_8));
        try {
            // 2) manda o pedido criptografado
            HttpURLConnection post = (HttpURLConnection) new URL(relay + "/" + cmdTopic).openConnection();
            post.setRequestMethod("POST"); post.setDoOutput(true); post.setConnectTimeout(15000); post.setReadTimeout(15000);
            byte[] body = b64u(seal(cmd.toString().getBytes(StandardCharsets.UTF_8), cmdTopic)).getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = post.getOutputStream()) { os.write(body); }
            if (post.getResponseCode() >= 300) throw new Exception("envio " + post.getResponseCode());
            post.disconnect();
            // 3) espera a resposta com o mesmo id (até ~60s)
            long end = System.currentTimeMillis() + 60000; String line;
            while (System.currentTimeMillis() < end && (line = rd.readLine()) != null) {
                if (line.trim().isEmpty()) continue;
                JSONObject ev = new JSONObject(line);
                if (!"message".equals(ev.optString("event"))) continue;
                JSONObject res;
                try {
                    JSONObject att = ev.optJSONObject("attachment");
                    if (att != null) {
                        HttpURLConnection g = (HttpURLConnection) new URL(att.getString("url")).openConnection();
                        res = open(readAll(g.getInputStream()), resTopic);
                    } else res = open(unb64u(ev.getString("message")), resTopic);
                } catch (Exception e) { continue; }
                if (id.equals(res.optString("id"))) return res;
            }
            throw new Exception("sem resposta");
        } finally { try { rd.close(); sub.disconnect(); } catch (Exception ignored) {} }
    }
}
