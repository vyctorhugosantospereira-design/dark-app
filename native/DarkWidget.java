package com.darkweaver.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.util.Base64;
import android.view.View;
import android.widget.RemoteViews;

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
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

// 📲 Widget da tela inicial: DarkCoins, nível e quem tá na call.
// Pede os dados pro Dark pela mesma ponte criptografada do app (ntfy + AES-256-GCM) e guarda o último resultado.
// Atualiza sozinho (~15 min), quando abre o app e no 🔄. O botão 🎮 abre o último jogo no PC (liga o PC se precisar).
public class DarkWidget extends AppWidgetProvider {
    static final String ATUALIZAR = "com.darkweaver.app.WIDGET_ATUALIZAR";
    static final String JOGAR = "com.darkweaver.app.WIDGET_JOGAR";
    static final String MUSICA = "com.darkweaver.app.WIDGET_MUSICA";
    static final String PREFS = "dark_w";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        desenhar(ctx, null); // mostra o que já tem na hora
        buscar(ctx, "widget", goAsync());
    }

    @Override
    public void onEnabled(Context ctx) { agendar(ctx, true); }

    @Override
    public void onDisabled(Context ctx) { agendar(ctx, false); }

    @Override
    public void onReceive(Context ctx, Intent i) {
        String a = i.getAction();
        if (ATUALIZAR.equals(a)) { status(ctx, "atualizando…"); buscar(ctx, "widget", goAsync()); return; }
        if (JOGAR.equals(a)) { status(ctx, "🎮 mandando…"); buscar(ctx, "jogar", goAsync()); return; }
        if (MUSICA.equals(a)) { buscar(ctx, "musica:" + i.getStringExtra("cmd"), goAsync()); return; }
        super.onReceive(ctx, i);
    }

    // chamado pelo app (DarkNativePlugin.widgetCfg) depois de parear
    static void atualizarJa(Context ctx) {
        Intent i = new Intent(ctx, DarkWidget.class); i.setAction(ATUALIZAR);
        ctx.sendBroadcast(i);
        agendar(ctx, temWidget(ctx));
    }

    static boolean temWidget(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        for (Class<?> c : new Class<?>[] { DarkWidget.class, DarkWidgetSaldo.class, DarkWidgetMusica.class }) {
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, c));
            if (ids != null && ids.length > 0) return true;
        }
        return false;
    }

    static PendingIntent piMusica(Context ctx, String cmd, int req) {
        Intent i = new Intent(ctx, DarkWidget.class); i.setAction(MUSICA); i.putExtra("cmd", cmd);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getBroadcast(ctx, req, i, fl);
    }

    static PendingIntent pi(Context ctx, String acao, int req) {
        Intent i = new Intent(ctx, DarkWidget.class); i.setAction(acao);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getBroadcast(ctx, req, i, fl);
    }

    static void agendar(Context ctx, boolean ligar) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent p = pi(ctx, ATUALIZAR, 7);
        am.cancel(p);
        if (ligar) am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES, AlarmManager.INTERVAL_FIFTEEN_MINUTES, p);
    }

    // ---------- pedir os dados pro Dark ----------
    static void buscar(final Context c, final String op, final PendingResult pr) {
        final Context ctx = c.getApplicationContext();
        new Thread(() -> {
            try {
                SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                String key = p.getString("key", ""), cmd = p.getString("cmd", ""), res = p.getString("res", ""), relay = p.getString("relay", "https://ntfy.sh");
                if (key.isEmpty() || cmd.isEmpty()) { status(ctx, "abre o app do Dark uma vez pra conectar"); return; }
                JSONObject args = new JSONObject(); String opReal = op;
                if ("jogar".equals(op)) args.put("jogo", "");
                if (op.startsWith("musica:")) { opReal = "musicaCtl"; args.put("acao", op.substring(7)); }
                JSONObject r = pedir(relay.replaceAll("/+$", ""), unb64u(key), cmd, res, opReal, args, 25000);
                if (!r.optBoolean("ok")) { status(ctx, "❌ " + r.optString("error", "erro")); return; }
                JSONObject d = r.optJSONObject("data");
                if ("jogar".equals(op)) { status(ctx, d == null ? "🎮 ok" : d.optString("reply", "🎮 ok").replace("**", "")); buscarDepois(ctx, 20000); return; }
                if (op.startsWith("musica:")) {
                    JSONObject info = d == null ? null : d.optJSONObject("info"); JSONObject cur = info == null ? null : info.optJSONObject("current");
                    String dados = p.getString("dados", "{}"); JSONObject dd = new JSONObject(dados.isEmpty() ? "{}" : dados);
                    if (info != null) { dd.put("tocando", info.optBoolean("playing")); dd.put("musica", cur == null ? JSONObject.NULL : (cur.optString("title") + (cur.optString("author").isEmpty() ? "" : " — " + cur.optString("author")))); p.edit().putString("dados", dd.toString()).apply(); }
                    desenhar(ctx, null); return;
                }
                if (d != null) { p.edit().putString("dados", d.toString()).putLong("em", System.currentTimeMillis()).apply(); }
                desenhar(ctx, null);
            } catch (Exception e) {
                status(ctx, "sem conexão — toca 🔄 pra tentar de novo");
            } finally { if (pr != null) pr.finish(); }
        }).start();
    }

    // depois de "jogar", atualiza de novo em alguns segundos
    static void buscarDepois(Context ctx, long ms) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + ms, pi(ctx, ATUALIZAR, 8));
    }

    static JSONObject pedir(String relay, byte[] key, String cmdTopic, String resTopic, String op, JSONObject args, int ms) throws Exception {
        String id = b64u(rnd(9));
        JSONObject cmd = new JSONObject();
        cmd.put("id", id); cmd.put("op", op); cmd.put("v", 1); cmd.put("ts", System.currentTimeMillis()); cmd.put("args", args);
        // 1) escuta as respostas ANTES de mandar
        HttpURLConnection sub = (HttpURLConnection) new URL(relay + "/" + resTopic + "/json?since=" + (System.currentTimeMillis() / 1000 - 5)).openConnection();
        sub.setConnectTimeout(12000); sub.setReadTimeout(ms);
        BufferedReader rd = new BufferedReader(new InputStreamReader(sub.getInputStream(), StandardCharsets.UTF_8));
        try {
            // 2) manda o pedido criptografado
            HttpURLConnection post = (HttpURLConnection) new URL(relay + "/" + cmdTopic).openConnection();
            post.setRequestMethod("POST"); post.setDoOutput(true); post.setConnectTimeout(12000); post.setReadTimeout(12000);
            byte[] body = b64u(seal(key, cmd.toString().getBytes(StandardCharsets.UTF_8), cmdTopic)).getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = post.getOutputStream()) { os.write(body); }
            if (post.getResponseCode() >= 300) throw new Exception("envio " + post.getResponseCode());
            post.disconnect();
            // 3) espera a resposta com o mesmo id
            long fim = System.currentTimeMillis() + ms; String line;
            while (System.currentTimeMillis() < fim && (line = rd.readLine()) != null) {
                if (line.trim().isEmpty()) continue;
                JSONObject ev = new JSONObject(line);
                if (!"message".equals(ev.optString("event"))) continue;
                JSONObject r;
                try {
                    JSONObject att = ev.optJSONObject("attachment");
                    if (att != null) {
                        HttpURLConnection g = (HttpURLConnection) new URL(att.getString("url")).openConnection();
                        r = open(key, readAll(g.getInputStream()), resTopic);
                    } else r = open(key, unb64u(ev.getString("message")), resTopic);
                } catch (Exception e) { continue; }
                if (id.equals(r.optString("id"))) return r;
            }
            throw new Exception("sem resposta");
        } finally { try { rd.close(); sub.disconnect(); } catch (Exception ignored) {} }
    }

    // ---------- desenhar ----------
    static void status(Context ctx, String txt) { desenhar(ctx, txt); }

    static void desenhar(Context ctx, String aviso) {
        try {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.dark_widget);
            String js = p.getString("dados", "");
            String[] t = textos(js, p.getLong("em", 0));
            v.setTextViewText(R.id.dw_coins, t[0]);
            v.setTextViewText(R.id.dw_nivel, t[1]);
            v.setTextViewText(R.id.dw_call, t[2]);
            v.setTextViewText(R.id.dw_musica, t[3]);
            v.setViewVisibility(R.id.dw_musica, t[3].isEmpty() ? View.GONE : View.VISIBLE);
            v.setTextViewText(R.id.dw_rodape, aviso != null ? aviso : t[4]);
            v.setOnClickPendingIntent(R.id.dw_atualizar, pi(ctx, ATUALIZAR, 1));
            v.setOnClickPendingIntent(R.id.dw_jogar, pi(ctx, JOGAR, 2));
            Intent app = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (app != null) v.setOnClickPendingIntent(R.id.dw_raiz, PendingIntent.getActivity(ctx, 3, app, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0)));
            AppWidgetManager m = AppWidgetManager.getInstance(ctx);
            m.updateAppWidget(new ComponentName(ctx, DarkWidget.class), v);
            PendingIntent abrir = app == null ? null : PendingIntent.getActivity(ctx, 4, app, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
            // 💰 widget pequeno: só o saldo
            RemoteViews s = new RemoteViews(ctx.getPackageName(), R.layout.dark_widget_saldo);
            s.setTextViewText(R.id.dws_coins, t[0].replace(" DarkCoins", ""));
            s.setTextViewText(R.id.dws_nivel, t[1].replaceAll("  •  \\d+/\\d+ XP", "").replace("  •  ", " • ").replace(" no servidor", ""));
            if (abrir != null) s.setOnClickPendingIntent(R.id.dws_raiz, abrir);
            s.setOnClickPendingIntent(R.id.dws_atualizar, pi(ctx, ATUALIZAR, 5));
            m.updateAppWidget(new ComponentName(ctx, DarkWidgetSaldo.class), s);
            // 🎵 widget de música
            RemoteViews mu = new RemoteViews(ctx.getPackageName(), R.layout.dark_widget_musica);
            boolean toc = false; try { toc = new JSONObject(js.isEmpty() ? "{}" : js).optBoolean("tocando"); } catch (Exception ignored) {}
            mu.setTextViewText(R.id.dwm_titulo, t[3].isEmpty() ? "🎵 nada tocando" : t[3]);
            mu.setTextViewText(R.id.dwm_play, toc ? "⏸" : "▶");
            mu.setTextViewText(R.id.dwm_status, aviso != null ? aviso : "");
            mu.setOnClickPendingIntent(R.id.dwm_play, piMusica(ctx, toc ? "pause" : "resume", 41));
            mu.setOnClickPendingIntent(R.id.dwm_prox, piMusica(ctx, "skip", 42));
            mu.setOnClickPendingIntent(R.id.dwm_ant, piMusica(ctx, "previous", 43));
            if (abrir != null) mu.setOnClickPendingIntent(R.id.dwm_titulo, abrir);
            m.updateAppWidget(new ComponentName(ctx, DarkWidgetMusica.class), mu);
        } catch (Exception ignored) {}
    }

    // [coins, nível, calls, música, rodapé] — separado pra dar pra testar fora do Android
    static String[] textos(String js, long em) {
        String coins = "💰 — DarkCoins", nivel = "⭐ toca 🔄 pra carregar", call = "", mus = "", rod = "";
        try {
            if (js != null && !js.isEmpty()) {
                JSONObject d = new JSONObject(js);
                coins = "💰 " + String.format(new Locale("pt", "BR"), "%,d", d.optLong("coins")) + " DarkCoins";
                nivel = "⭐ Nível " + d.optInt("lvl") + "  •  " + d.optInt("xp") + "/" + d.optInt("prox") + " XP" + (d.optInt("pos") > 0 ? "  •  #" + d.optInt("pos") + " no servidor" : "");
                JSONArray cs = d.optJSONArray("calls");
                StringBuilder sb = new StringBuilder();
                if (cs == null || cs.length() == 0) sb.append("🔇 ninguém na call agora");
                else for (int i = 0; i < cs.length(); i++) {
                    JSONObject c = cs.getJSONObject(i); JSONArray ps = c.optJSONArray("pessoas");
                    int n = (ps == null ? 0 : ps.length()) + c.optInt("mais");
                    if (sb.length() > 0) sb.append("\n");
                    String nm = c.optString("nome");
                    boolean icone = nm.length() > 0 && !Character.isLetterOrDigit(nm.codePointAt(0)); // canal já começa com emoji
                    sb.append(icone ? "" : "🎧 ").append(nm).append(" (").append(n).append("): ");
                    for (int k = 0; ps != null && k < ps.length(); k++) {
                        JSONObject q = ps.getJSONObject(k);
                        if (k > 0) sb.append(", ");
                        sb.append(q.optBoolean("eu") ? "você" : q.optString("nome"));
                        if (q.optBoolean("mudo")) sb.append(" 🔇");
                    }
                    if (c.optInt("mais") > 0) sb.append(" +").append(c.optInt("mais"));
                }
                call = sb.toString();
                String mu = d.optString("musica", "");
                if (!mu.isEmpty() && !"null".equals(mu)) mus = "🎵 " + mu;
                if (em > 0) rod = "atualizado " + new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date(em));
            }
        } catch (Exception ignored) {}
        return new String[] { coins, nivel, call, mus, rod };
    }

    // ---------- cripto (igual ao app-ponte.js) ----------
    static byte[] rnd(int n) { byte[] b = new byte[n]; new SecureRandom().nextBytes(b); return b; }
    static byte[] seal(byte[] key, byte[] data, String aad) throws Exception {
        byte[] iv = rnd(12);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        c.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        byte[] ct = c.doFinal(data);
        byte[] out = new byte[12 + ct.length]; System.arraycopy(iv, 0, out, 0, 12); System.arraycopy(ct, 0, out, 12, ct.length);
        return out;
    }
    static JSONObject open(byte[] key, byte[] all, String aad) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, all, 0, 12));
        c.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return new JSONObject(new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8));
    }
    static String b64u(byte[] b) { return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP); }
    static byte[] unb64u(String s) { return Base64.decode(s, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP); }
    static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toByteArray();
    }
}
