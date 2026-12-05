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
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;

// 🔔 NOTIFICAÇÕES COM O APP FECHADO: fica conectado no correio do app (mesmo tópico de respostas, criptografado)
// e transforma os avisos do Dark em notificação: alguém entrou na call, te marcaram, live, promoção, daily, PC ligou...
// A notificação fixa tem o atalho "🎙️ Falar com o Dark".
public class DarkPushService extends Service {
    public static volatile boolean running = false;
    public static volatile boolean conectado = false;
    static final String CH_FIXO = "dark_push_fixo", CH_AVISOS = "dark_avisos";
    static final int NOTIF = 4203;

    private volatile boolean stopped = false;
    private String relay, resTopic; private byte[] key;
    private Thread loop; private HttpURLConnection sub;
    private final LinkedHashSet<String> vistos = new LinkedHashSet<>();
    private int nid = 5000;

    @Override public IBinder onBind(Intent i) { return null; }

    static PendingIntent abrirApp(Context c, String acao, int req) {
        Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (open == null) open = new Intent();
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (acao != null) open.putExtra("dark_acao", acao);
        return PendingIntent.getActivity(c, req, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    // 📱 "cadê meu celular": toca alto no volume de ALARME (toca mesmo no silencioso) por até 1 minuto
    static Ringtone toque; static int volAntes = -1;
    void tocarAlto() {
        try {
            pararToque(this);
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            volAntes = am.getStreamVolume(AudioManager.STREAM_ALARM);
            am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0);
            Uri u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM); if (u == null) u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            toque = RingtoneManager.getRingtone(this, u);
            if (Build.VERSION.SDK_INT >= 21) toque.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            if (Build.VERSION.SDK_INT >= 28) toque.setLooping(true);
            toque.play();
            new Thread(() -> { try { Thread.sleep(60000); } catch (InterruptedException ignored) {} pararToque(this); }).start();
        } catch (Exception ignored) {}
    }
    static void pararToque(Context c) {
        try { if (toque != null) toque.stop(); } catch (Exception ignored) {}
        toque = null;
        try { if (volAntes >= 0) ((AudioManager) c.getSystemService(Context.AUDIO_SERVICE)).setStreamVolume(AudioManager.STREAM_ALARM, volAntes, 0); } catch (Exception ignored) {}
        volAntes = -1;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "parar_toque".equals(intent.getAction())) { pararToque(this); ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel("achar", 1); return START_STICKY; }
        if (running) return START_STICKY;
        SharedPreferences p = getSharedPreferences(DarkWidget.PREFS, Context.MODE_PRIVATE);
        relay = p.getString("relay", "https://ntfy.sh").replaceAll("/+$", "");
        resTopic = p.getString("res", "");
        try { key = DarkWidget.unb64u(p.getString("key", "")); } catch (Exception e) { key = new byte[0]; }
        fixa();
        if (resTopic.isEmpty() || key.length != 32) { stopSelf(); return START_NOT_STICKY; }
        running = true; stopped = false;
        loop = new Thread(this::escutar, "dark-push"); loop.start();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopped = true; running = false; conectado = false;
        try { if (sub != null) sub.disconnect(); } catch (Exception ignored) {}
        if (loop != null) loop.interrupt();
        super.onDestroy();
    }

    private void canais() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel(CH_FIXO, "Dark conectado (fixa)", NotificationManager.IMPORTANCE_MIN));
        nm.createNotificationChannel(new NotificationChannel(CH_AVISOS, "Avisos do Dark", NotificationManager.IMPORTANCE_HIGH));
    }

    // notificação fixa com o atalho de falar com o Dark
    private void fixa() {
        canais();
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH_FIXO) : new Notification.Builder(this);
        b.setContentTitle("Dark").setContentText("toca pra abrir • 🎙️ falar com o Dark").setSmallIcon(android.R.drawable.stat_notify_chat).setOngoing(true)
            .setContentIntent(abrirApp(this, null, 30));
        if (Build.VERSION.SDK_INT >= 20) {
            b.addAction(new Notification.Action.Builder(android.R.drawable.ic_btn_speak_now, "🎙️ Falar com o Dark", abrirApp(this, "falar", 31)).build());
            b.addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_agenda, "💰 DarkCoins", abrirApp(this, "coins", 32)).build());
        }
        Notification n = b.build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIF, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(NOTIF, n);
    }

    private void mostrar(JSONObject push) {
        try {
            canais();
            String titulo = push.optString("title", "Dark"), corpo = push.optString("body", ""), acao = push.optString("acao", ""), url = push.optString("url", "");
            PendingIntent pi;
            if ("achar".equals(acao)) {
                tocarAlto();
                Intent pa = new Intent(this, DarkPushService.class).setAction("parar_toque");
                pi = PendingIntent.getService(this, 77, pa, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            } else if (!url.isEmpty()) {
                Intent v = new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                pi = PendingIntent.getActivity(this, ++nid, v, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            } else pi = abrirApp(this, acao.isEmpty() ? null : acao, ++nid);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH_AVISOS) : new Notification.Builder(this);
            b.setContentTitle(titulo).setContentText(corpo).setStyle(new Notification.BigTextStyle().bigText(corpo))
                .setSmallIcon(android.R.drawable.stat_notify_chat).setAutoCancel(true).setContentIntent(pi);
            if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
            if ("daily".equals(acao) && Build.VERSION.SDK_INT >= 20) b.addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_add, "🎁 Pegar", abrirApp(this, "daily", ++nid)).build());
            String tag = push.optString("tag", "");
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (!tag.isEmpty()) nm.notify(tag, 1, b.build()); else nm.notify(++nid, b.build());
            // widget junto (saldo/call podem ter mudado)
            if ("daily".equals(acao) || "call".equals(acao)) DarkWidget.atualizarJa(this);
        } catch (Exception ignored) {}
    }

    private void escutar() {
        String since = String.valueOf(System.currentTimeMillis() / 1000 - 60); long backoff = 2000;
        while (!stopped) {
            try {
                sub = (HttpURLConnection) new URL(relay + "/" + resTopic + "/json?since=" + since).openConnection();
                sub.setConnectTimeout(20000); sub.setReadTimeout(120000);
                BufferedReader rd = new BufferedReader(new InputStreamReader(sub.getInputStream(), StandardCharsets.UTF_8));
                conectado = true; backoff = 2000; String line;
                while (!stopped && (line = rd.readLine()) != null) {
                    if (line.trim().isEmpty()) continue;
                    JSONObject ev; try { ev = new JSONObject(line); } catch (Exception e) { continue; }
                    if (!"message".equals(ev.optString("event"))) continue;
                    since = ev.optString("id", since);
                    if (ev.optJSONObject("attachment") != null) continue; // respostas grandes do app: não são aviso
                    JSONObject m; try { m = DarkWidget.open(key, DarkWidget.unb64u(ev.getString("message")), resTopic); } catch (Exception e) { continue; }
                    JSONObject push = m.optJSONObject("push"); if (push == null) continue; // resposta de comando: o app é que lê
                    String id = m.optString("id");
                    if (vistos.contains(id)) continue; vistos.add(id); if (vistos.size() > 200) vistos.remove(vistos.iterator().next());
                    mostrar(push);
                }
            } catch (Exception e) { /* caiu: tenta de novo */ }
            conectado = false;
            if (stopped) break;
            try { Thread.sleep(backoff); } catch (InterruptedException e) { break; }
            backoff = Math.min(60000, backoff * 2);
        }
    }
}
