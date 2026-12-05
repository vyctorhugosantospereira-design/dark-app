package com.darkweaver.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.AlarmClock;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.text.Normalizer;
import java.util.Calendar;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

// Comandos do celular pro Dark: alarme, abrir app, lanterna, bateria e o "sempre escutando".
@CapacitorPlugin(
    name = "DarkNative",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microfone"),
        @Permission(strings = { "android.permission.POST_NOTIFICATIONS" }, alias = "notificacoes")
    }
)
public class DarkNativePlugin extends Plugin {

    // ---------- alarme de verdade no relógio do celular ----------
    @PluginMethod
    public void alarme(PluginCall call) {
        try {
            int hora, minuto;
            if (call.getData().has("at")) {
                Calendar c = Calendar.getInstance();
                c.setTimeInMillis(call.getLong("at", System.currentTimeMillis()));
                hora = c.get(Calendar.HOUR_OF_DAY); minuto = c.get(Calendar.MINUTE);
            } else { hora = call.getInt("hora", 7); minuto = call.getInt("minuto", 0); }
            DarkActions.setAlarm(getContext(), hora, minuto, call.getString("texto", "Dark"));
            JSObject r = new JSObject(); r.put("ok", true); r.put("hora", hora); r.put("minuto", minuto);
            call.resolve(r);
        } catch (Exception e) { call.reject("não consegui criar o alarme: " + e.getMessage()); }
    }

    @PluginMethod
    public void abrirApp(PluginCall call) {
        String nome = call.getString("nome", "");
        String r = DarkActions.openApp(getContext(), nome);
        if (r == null) call.reject("não achei o app \"" + nome + "\" no celular");
        else { JSObject o = new JSObject(); o.put("app", r); call.resolve(o); }
    }

    @PluginMethod
    public void lanterna(PluginCall call) {
        try { DarkActions.torch(getContext(), call.getBoolean("on", true)); call.resolve(); }
        catch (Exception e) { call.reject("lanterna: " + e.getMessage()); }
    }

    @PluginMethod
    public void ligarPC(PluginCall call) {
        final String mac = call.getString("mac", "");
        new Thread(() -> {
            try { DarkActions.wakeOnLan(getContext(), mac); call.resolve(); }
            catch (Exception e) { call.reject("não consegui mandar o sinal: " + e.getMessage()); }
        }).start();
    }

    @PluginMethod
    public void bateria(PluginCall call) {
        JSObject o = new JSObject();
        o.put("nivel", DarkActions.batteryLevel(getContext()));
        o.put("carregando", DarkActions.charging(getContext()));
        call.resolve(o);
    }

    // ---------- 📲 widget da tela inicial: guarda a chave da ponte pro widget pedir os dados sozinho ----------
    @PluginMethod
    public void widgetCfg(PluginCall call) {
        try {
            getContext().getSharedPreferences(DarkWidget.PREFS, Context.MODE_PRIVATE).edit()
                .putString("relay", call.getString("relay", "https://ntfy.sh"))
                .putString("key", call.getString("key", ""))
                .putString("cmd", call.getString("cmd", ""))
                .putString("res", call.getString("res", ""))
                .apply();
            if (DarkWidget.temWidget(getContext())) DarkWidget.atualizarJa(getContext());
            JSObject o = new JSObject(); o.put("temWidget", DarkWidget.temWidget(getContext()));
            call.resolve(o);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    // ---------- 🔔 notificações com o app fechado ----------
    @PluginMethod
    public void pushIniciar(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notificacoes") != PermissionState.GRANTED) { requestPermissionForAlias("notificacoes", call, "permPush"); return; }
        iniciarPush(call);
    }
    @PermissionCallback
    private void permPush(PluginCall call) { iniciarPush(call); }
    private void iniciarPush(PluginCall call) {
        try {
            Context c = getContext();
            c.getSharedPreferences("dark", Context.MODE_PRIVATE).edit().putBoolean("push_ligado", true).apply();
            c.stopService(new Intent(c, DarkPushService.class));
            Intent i = new Intent(c, DarkPushService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
            call.resolve();
        } catch (Exception e) { call.reject("não consegui ligar as notificações: " + e.getMessage()); }
    }
    @PluginMethod
    public void pushParar(PluginCall call) {
        getContext().getSharedPreferences("dark", Context.MODE_PRIVATE).edit().putBoolean("push_ligado", false).apply();
        getContext().stopService(new Intent(getContext(), DarkPushService.class));
        call.resolve();
    }
    @PluginMethod
    public void pushStatus(PluginCall call) {
        JSObject o = new JSObject();
        o.put("ligado", DarkPushService.running); o.put("conectado", DarkPushService.conectado);
        o.put("salvo", getContext().getSharedPreferences("dark", Context.MODE_PRIVATE).getBoolean("push_ligado", false));
        call.resolve(o);
    }
    // o que a pessoa tocou na notificação (daily, coins, falar...) — o app lê e abre a tela certa
    @PluginMethod
    public void pendente(PluginCall call) {
        SharedPreferences p = getContext().getSharedPreferences("dark", Context.MODE_PRIVATE);
        String a = p.getString("acao_pendente", "");
        p.edit().remove("acao_pendente").apply();
        JSObject o = new JSObject(); o.put("acao", a); call.resolve(o);
    }

    // ---------- sempre escutando ----------
    @PluginMethod
    public void escutaIniciar(PluginCall call) {
        if (getPermissionState("microfone") != PermissionState.GRANTED) { requestPermissionForAlias("microfone", call, "permEscuta"); return; }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notificacoes") != PermissionState.GRANTED) { requestPermissionForAlias("notificacoes", call, "permEscuta"); return; }
        startListen(call);
    }

    @PermissionCallback
    private void permEscuta(PluginCall call) {
        if (getPermissionState("microfone") != PermissionState.GRANTED) { call.reject("sem permissão de microfone"); return; }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notificacoes") != PermissionState.GRANTED) { requestPermissionForAlias("notificacoes", call, "permEscutaNotif"); return; }
        startListen(call);
    }

    @PermissionCallback
    private void permEscutaNotif(PluginCall call) { startListen(call); }

    private void startListen(PluginCall call) {
        try {
            SharedPreferences p = getContext().getSharedPreferences("dark", Context.MODE_PRIVATE);
            p.edit()
                .putString("relay", call.getString("relay", "https://ntfy.sh"))
                .putString("key", call.getString("key", ""))
                .putString("cmd", call.getString("cmd", ""))
                .putString("res", call.getString("res", ""))
                .putString("palavras", call.getString("palavras", "dark,jarvis,darkweaver,darque,dárque"))
                .putBoolean("falar", call.getBoolean("falar", true))
                .putBoolean("ligado", true)
                .apply();
            Intent i = new Intent(getContext(), DarkListenService.class);
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i); else getContext().startService(i);
            call.resolve();
        } catch (Exception e) { call.reject("não consegui ligar a escuta: " + e.getMessage()); }
    }

    @PluginMethod
    public void escutaParar(PluginCall call) {
        getContext().getSharedPreferences("dark", Context.MODE_PRIVATE).edit().putBoolean("ligado", false).apply();
        getContext().stopService(new Intent(getContext(), DarkListenService.class));
        call.resolve();
    }

    @PluginMethod
    public void escutaStatus(PluginCall call) {
        JSObject o = new JSObject();
        o.put("ligado", DarkListenService.running);
        o.put("ouvido", DarkListenService.lastHeard);
        call.resolve(o);
    }

    // ---------- ponte de casa (celular que fica em casa e liga o PC de qualquer lugar) ----------
    @PluginMethod
    public void baseIniciar(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notificacoes") != PermissionState.GRANTED) { requestPermissionForAlias("notificacoes", call, "permBase"); return; }
        startBase(call);
    }

    @PermissionCallback
    private void permBase(PluginCall call) { startBase(call); }

    private void startBase(PluginCall call) {
        try {
            String key = call.getString("key", ""), cmd = call.getString("cmd", ""), res = call.getString("res", "");
            if (key.isEmpty() || cmd.isEmpty() || res.isEmpty()) { call.reject("faltou o código da ponte"); return; }
            getContext().getSharedPreferences("dark", Context.MODE_PRIVATE).edit()
                .putString("base_relay", call.getString("relay", "https://ntfy.sh"))
                .putString("base_key", key).putString("base_cmd", cmd).putString("base_res", res)
                .putBoolean("base_ligado", true).apply();
            Context c = getContext();
            c.stopService(new Intent(c, DarkBaseService.class));
            Intent i = new Intent(c, DarkBaseService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
            // pede pra não ser morto pela economia de bateria
            try {
                android.os.PowerManager pm = (android.os.PowerManager) c.getSystemService(Context.POWER_SERVICE);
                if (Build.VERSION.SDK_INT >= 23 && !pm.isIgnoringBatteryOptimizations(c.getPackageName())) {
                    Intent b = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:" + c.getPackageName()));
                    b.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); c.startActivity(b);
                }
            } catch (Exception ignored) {}
            call.resolve();
        } catch (Exception e) { call.reject("não consegui ligar a ponte: " + e.getMessage()); }
    }

    @PluginMethod
    public void baseParar(PluginCall call) {
        getContext().getSharedPreferences("dark", Context.MODE_PRIVATE).edit().putBoolean("base_ligado", false).apply();
        getContext().stopService(new Intent(getContext(), DarkBaseService.class));
        call.resolve();
    }

    @PluginMethod
    public void baseStatus(PluginCall call) {
        JSObject o = new JSObject();
        o.put("ligado", DarkBaseService.running);
        o.put("conectado", DarkBaseService.conectado);
        o.put("ultimoSinal", DarkBaseService.ultimoSinal);
        o.put("salvo", getContext().getSharedPreferences("dark", Context.MODE_PRIVATE).getBoolean("base_ligado", false));
        call.resolve(o);
    }

    // ---------- 📺 IPTV ----------
    // baixa a lista M3U pelo Android (sem bloqueio de CORS, aceita http://)
    @PluginMethod
    public void baixarTexto(PluginCall call) {
        final String url = call.getString("url", "");
        new Thread(() -> {
            java.net.HttpURLConnection c = null;
            try {
                String u = url; int redir = 0;
                while (true) {
                    c = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
                    c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setInstanceFollowRedirects(false);
                    c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 10) Dark");
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400 && c.getHeaderField("Location") != null && redir++ < 5) { u = new java.net.URL(new java.net.URL(u), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
                    if (code != 200) { call.reject("a lista respondeu " + code); return; }
                    break;
                }
                java.io.InputStream in = c.getInputStream();
                if ("gzip".equalsIgnoreCase(c.getContentEncoding()) || url.endsWith(".gz")) in = new java.util.zip.GZIPInputStream(in);
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n;
                while ((n = in.read(buf)) > 0) { bo.write(buf, 0, n); if (bo.size() > 15 * 1024 * 1024) { call.reject("lista grande demais"); return; } }
                JSObject o = new JSObject(); o.put("texto", bo.toString("UTF-8")); call.resolve(o);
            } catch (Exception e) { call.reject("não consegui baixar: " + e.getMessage()); }
            finally { if (c != null) c.disconnect(); }
        }).start();
    }

    @PluginMethod
    public void tocarTV(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), DarkPlayerActivity.class);
            i.putExtra("canais", call.getArray("canais").toString());
            i.putExtra("index", call.getInt("index", 0));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("não consegui abrir o player: " + e.getMessage()); }
    }

    // atalho do "Início" da TV: abre o app se estiver instalado (nome exato), senão abre o link (YouTube, site oficial ou Play Store)
    @PluginMethod
    public void abrirAtalho(PluginCall call) {
        Context c = getContext();
        String app = call.getString("app", ""), url = call.getString("url", "");
        try {
            if (!app.isEmpty()) {
                PackageManager pm = c.getPackageManager();
                for (String pkg : app.split(",")) {
                    Intent li = pm.getLaunchIntentForPackage(pkg.trim());
                    if (li == null) li = pm.getLeanbackLaunchIntentForPackage(pkg.trim());
                    if (li != null) { li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); c.startActivity(li); JSObject o = new JSObject(); o.put("como", "app"); call.resolve(o); return; }
                }
            }
            if (url.isEmpty()) { call.reject("app não instalado"); return; }
            Intent v = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)); v.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(v); JSObject o = new JSObject(); o.put("como", "link"); call.resolve(o);
        } catch (Exception e) { call.reject("não consegui abrir: " + e.getMessage()); }
    }

    // addon .zip: baixa e lê os arquivos de texto (nada é executado nem gravado)
    @PluginMethod
    public void baixarZip(PluginCall call) {
        final String url = call.getString("url", "");
        new Thread(() -> {
            java.net.HttpURLConnection c = null;
            try {
                String u = url; int redir = 0;
                while (true) {
                    c = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
                    c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setInstanceFollowRedirects(false);
                    c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 10) Dark");
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400 && c.getHeaderField("Location") != null && redir++ < 5) { u = new java.net.URL(new java.net.URL(u), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
                    if (code != 200) { call.reject("o link respondeu " + code); return; }
                    break;
                }
                java.util.Map<String, String> arq = DarkZip.ler(new java.io.BufferedInputStream(c.getInputStream()));
                JSObject files = new JSObject(); com.getcapacitor.JSArray outros = new com.getcapacitor.JSArray();
                for (java.util.Map.Entry<String, String> e : arq.entrySet()) { if (e.getValue() == null) outros.put(e.getKey()); else files.put(e.getKey(), e.getValue()); }
                JSObject o = new JSObject(); o.put("arquivos", files); o.put("outros", outros); call.resolve(o);
            } catch (Exception e) { call.reject("não consegui abrir o zip: " + e.getMessage()); }
            finally { if (c != null) c.disconnect(); }
        }).start();
    }
}
