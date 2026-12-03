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
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Base64;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.LinkedHashSet;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

// 📡 PONTE DE CASA: um celular que fica em casa (Wi-Fi + carregador). Fica escutando o pedido criptografado
// "liga o PC" que o bot manda e dispara o Wake-on-LAN na rede de casa. Assim dá pra ligar o PC de qualquer lugar.
// Avisa o bot a cada minuto que está aqui (o bot só usa ele se estiver online).
public class DarkBaseService extends Service {
    public static volatile boolean running = false;
    public static volatile boolean conectado = false;
    public static volatile long ultimoSinal = 0;
    private static final String CH = "dark_base";
    private static final int NOTIF = 4202;

    private volatile boolean stopped = false;
    private String relay, cmdTopic, resTopic, nome; private byte[] key;
    private PowerManager.WakeLock wl; private WifiManager.WifiLock wifiLock;
    private Thread loop, beat; private HttpURLConnection sub;
    private final LinkedHashSet<String> vistos = new LinkedHashSet<>();

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (running) return START_STICKY;
        SharedPreferences p = getSharedPreferences("dark", Context.MODE_PRIVATE);
        relay = p.getString("base_relay", "https://ntfy.sh").replaceAll("/+$", "");
        cmdTopic = p.getString("base_cmd", ""); resTopic = p.getString("base_res", "");
        key = Base64.decode(p.getString("base_key", ""), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        nome = (Build.MANUFACTURER + " " + Build.MODEL).trim();
        startAsForeground("📡 ponte de casa ligada: dá pra ligar o PC de qualquer lugar");
        if (cmdTopic.isEmpty() || key.length != 32) { stopSelf(); return START_NOT_STICKY; }
        running = true; stopped = false;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dark:base"); wl.acquire();
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            wifiLock = wm.createWifiLock(Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF, "dark:base"); wifiLock.acquire();
        } catch (Exception ignored) {}
        loop = new Thread(this::escutar, "dark-base"); loop.start();
        beat = new Thread(this::batidas, "dark-base-hb"); beat.start();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopped = true; running = false; conectado = false;
        try { if (sub != null) sub.disconnect(); } catch (Exception ignored) {}
        if (loop != null) loop.interrupt(); if (beat != null) beat.interrupt();
        try { if (wl != null && wl.isHeld()) wl.release(); } catch (Exception ignored) {}
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
        super.onDestroy();
    }

    private void startAsForeground(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CH, "Ponte de casa", NotificationManager.IMPORTANCE_LOW));
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = open == null ? null : PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        b.setContentTitle("Dark").setContentText(text).setSmallIcon(android.R.drawable.stat_sys_upload_done).setOngoing(true);
        if (pi != null) b.setContentIntent(pi);
        Notification n = b.build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIF, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(NOTIF, n);
    }

    private void notifyText(String text) {
        try { if (running) startAsForeground(text); } catch (Exception ignored) {}
    }

    // escuta os pedidos (fica conectado no correio; se cair, reconecta)
    private void escutar() {
        String since = "2m"; long backoff = 2000;
        while (!stopped) {
            try {
                sub = (HttpURLConnection) new URL(relay + "/" + cmdTopic + "/json?since=" + since).openConnection();
                sub.setConnectTimeout(20000); sub.setReadTimeout(120000);
                BufferedReader rd = new BufferedReader(new InputStreamReader(sub.getInputStream(), StandardCharsets.UTF_8));
                conectado = true; backoff = 2000; String line;
                while (!stopped && (line = rd.readLine()) != null) {
                    if (line.trim().isEmpty()) continue;
                    JSONObject ev; try { ev = new JSONObject(line); } catch (Exception e) { continue; }
                    if (!"message".equals(ev.optString("event"))) continue;
                    since = ev.optString("id", since);
                    JSONObject m; try { m = open(unb64u(ev.getString("message")), cmdTopic); } catch (Exception e) { continue; } // chave errada: ignora
                    String id = m.optString("id");
                    if (id.isEmpty() || vistos.contains(id) || Math.abs(System.currentTimeMillis() - m.optLong("ts", 0)) > 5 * 60000) continue;
                    vistos.add(id); if (vistos.size() > 200) vistos.remove(vistos.iterator().next());
                    JSONObject r = new JSONObject(); r.put("id", id);
                    String op = m.optString("op");
                    try {
                        if ("wol".equals(op)) {
                            DarkActions.wakeOnLan(this, m.optString("arg"));
                            ultimoSinal = System.currentTimeMillis();
                            notifyText("📡 mandei o sinal pra ligar o PC");
                        }
                        else if (!"ping".equals(op)) throw new Exception("pedido desconhecido");
                        r.put("ok", true);
                    } catch (Exception e) { r.put("ok", false); r.put("error", String.valueOf(e.getMessage())); }
                    publicar(r);
                }
            } catch (Exception e) { /* caiu: tenta de novo */ }
            conectado = false;
            if (stopped) break;
            try { Thread.sleep(backoff); } catch (InterruptedException e) { break; }
            backoff = Math.min(60000, backoff * 2);
        }
    }

    // "tô aqui" a cada minuto
    private void batidas() {
        while (!stopped) {
            try {
                JSONObject hb = new JSONObject(); hb.put("hb", true); hb.put("base", true); hb.put("nome", nome); hb.put("ts", System.currentTimeMillis());
                publicar(hb);
            } catch (Exception ignored) {}
            try { Thread.sleep(60000); } catch (InterruptedException e) { break; }
        }
    }

    private void publicar(JSONObject o) throws Exception {
        HttpURLConnection post = (HttpURLConnection) new URL(relay + "/" + resTopic).openConnection();
        post.setRequestMethod("POST"); post.setDoOutput(true); post.setConnectTimeout(15000); post.setReadTimeout(15000);
        byte[] body = b64u(seal(o.toString().getBytes(StandardCharsets.UTF_8), resTopic)).getBytes(StandardCharsets.UTF_8);
        try (OutputStream os = post.getOutputStream()) { os.write(body); }
        post.getResponseCode(); post.disconnect();
    }

    // Mesmo protocolo do bot: AES-256-GCM (iv 12 bytes + tag no fim), AAD = nome do tópico.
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
}
