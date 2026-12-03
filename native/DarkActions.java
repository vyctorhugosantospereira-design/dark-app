package com.darkweaver.app;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.os.BatteryManager;
import android.provider.AlarmClock;

import java.text.Normalizer;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

// Ações do celular usadas pelo plugin (app aberto) e pelo serviço de escuta (app fechado).
public class DarkActions {
    private static final Map<String, String> APPS = new HashMap<>();
    static {
        APPS.put("whatsapp", "com.whatsapp"); APPS.put("zap", "com.whatsapp"); APPS.put("whats", "com.whatsapp");
        APPS.put("instagram", "com.instagram.android"); APPS.put("insta", "com.instagram.android");
        APPS.put("youtube", "com.google.android.youtube"); APPS.put("spotify", "com.spotify.music");
        APPS.put("discord", "com.discord"); APPS.put("tiktok", "com.zhiliaoapp.musically"); APPS.put("telegram", "org.telegram.messenger");
        APPS.put("chrome", "com.android.chrome"); APPS.put("navegador", "com.android.chrome"); APPS.put("maps", "com.google.android.apps.maps"); APPS.put("mapa", "com.google.android.apps.maps");
        APPS.put("gmail", "com.google.android.gm"); APPS.put("email", "com.google.android.gm"); APPS.put("netflix", "com.netflix.mediaclient");
        APPS.put("free fire", "com.dts.freefireth"); APPS.put("roblox", "com.roblox.client"); APPS.put("facebook", "com.facebook.katana");
        APPS.put("twitter", "com.twitter.android"); APPS.put("x", "com.twitter.android"); APPS.put("uber", "com.ubercab"); APPS.put("ifood", "br.com.brainweb.ifood");
        APPS.put("nubank", "com.nu.production"); APPS.put("waze", "com.waze"); APPS.put("play store", "com.android.vending"); APPS.put("loja", "com.android.vending");
        APPS.put("square", "app.squarecloud"); APPS.put("claude", "com.anthropic.claude"); APPS.put("twitch", "tv.twitch.android.app");
    }

    static String norm(String s) {
        if (s == null) return "";
        String n = Normalizer.normalize(s.toLowerCase(Locale.ROOT), Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.replaceAll("[^a-z0-9 ]", " ").replaceAll("\\s+", " ").trim();
    }

    static void setAlarm(Context ctx, int hora, int minuto, String texto) {
        Intent i = new Intent(AlarmClock.ACTION_SET_ALARM);
        i.putExtra(AlarmClock.EXTRA_HOUR, hora);
        i.putExtra(AlarmClock.EXTRA_MINUTES, minuto);
        i.putExtra(AlarmClock.EXTRA_MESSAGE, texto == null ? "Dark" : texto);
        i.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
    }

    // Abre um app pelo nome falado ("whatsapp", "free fire"...). Retorna o nome do app aberto ou null.
    static String openApp(Context ctx, String nome) {
        String q = norm(nome).replaceAll("^(o|a|app|aplicativo) ", "");
        PackageManager pm = ctx.getPackageManager();
        String pkg = APPS.get(q);
        if (pkg != null) {
            Intent li = pm.getLaunchIntentForPackage(pkg);
            if (li != null) { li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); ctx.startActivity(li); return q; }
        }
        if (q.equals("camera") || q.equals("camera do celular")) {
            Intent c = new Intent("android.media.action.STILL_IMAGE_CAMERA"); c.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); ctx.startActivity(c); return "câmera";
        }
        if (q.startsWith("configurac") || q.equals("ajustes")) {
            Intent c = new Intent(android.provider.Settings.ACTION_SETTINGS); c.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); ctx.startActivity(c); return "configurações";
        }
        Intent main = new Intent(Intent.ACTION_MAIN, null); main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(main, 0);
        ResolveInfo best = null; int bestScore = 0;
        for (ResolveInfo ri : apps) {
            String label = norm(String.valueOf(ri.loadLabel(pm)));
            int sc = label.equals(q) ? 100 : label.startsWith(q) ? 80 : label.contains(q) ? 60 : q.contains(label) && label.length() > 2 ? 40 : 0;
            if (sc > bestScore) { bestScore = sc; best = ri; }
        }
        if (best == null) return null;
        Intent li = pm.getLaunchIntentForPackage(best.activityInfo.packageName);
        if (li == null) return null;
        li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); ctx.startActivity(li);
        return String.valueOf(best.loadLabel(pm));
    }

    static void torch(Context ctx, boolean on) throws Exception {
        CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
        for (String id : cm.getCameraIdList()) {
            Boolean flash = cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            if (flash != null && flash) { cm.setTorchMode(id, on); return; }
        }
        throw new Exception("o celular não tem flash");
    }

    // Liga o PC: manda o "pacote mágico" do Wake-on-LAN pela rede de casa (broadcast UDP, portas 9 e 7).
    static void wakeOnLan(Context ctx, String mac) throws Exception {
        String hex = mac.replaceAll("[^0-9A-Fa-f]", "");
        if (hex.length() != 12) throw new Exception("endereço da placa de rede inválido");
        byte[] m = new byte[6];
        for (int i = 0; i < 6; i++) m[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        byte[] pkt = new byte[6 + 16 * 6];
        for (int i = 0; i < 6; i++) pkt[i] = (byte) 0xFF;
        for (int i = 6; i < pkt.length; i += 6) System.arraycopy(m, 0, pkt, i, 6);
        java.util.List<java.net.InetAddress> alvos = new java.util.ArrayList<>();
        alvos.add(java.net.InetAddress.getByName("255.255.255.255"));
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            android.net.DhcpInfo d = wm == null ? null : wm.getDhcpInfo();
            if (d != null && d.ipAddress != 0) {
                int bc = (d.ipAddress & d.netmask) | ~d.netmask;
                byte[] q = new byte[4]; for (int k = 0; k < 4; k++) q[k] = (byte) ((bc >> (k * 8)) & 0xFF);
                alvos.add(java.net.InetAddress.getByAddress(q));
            }
        } catch (Exception ignored) {}
        // todas as redes do aparelho (Wi-Fi, cabo, TV Box): manda no broadcast de cada uma
        try {
            for (java.net.NetworkInterface ni : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (java.net.InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    java.net.InetAddress b = ia.getBroadcast();
                    if (b != null && !alvos.contains(b)) alvos.add(b);
                }
            }
        } catch (Exception ignored) {}
        try (java.net.DatagramSocket s = new java.net.DatagramSocket()) {
            s.setBroadcast(true);
            for (int vez = 0; vez < 3; vez++)
                for (java.net.InetAddress a : alvos)
                    for (int porta : new int[] { 9, 7 }) s.send(new java.net.DatagramPacket(pkt, pkt.length, a, porta));
        }
    }

    static int batteryLevel(Context ctx) {
        BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
        return bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
    }

    static boolean charging(Context ctx) {
        Intent b = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        int st = b == null ? -1 : b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        return st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL;
    }
}
