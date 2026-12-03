package com.darkweaver.app;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

// 📺 Player de TV do Dark: tela cheia, ▲▼ (ou CH+/CH-) troca de canal, ◀▶ volta/avança fonte, OK mostra os controles.
// Se um link do canal cair, tenta o próximo link do mesmo canal sozinho.
@OptIn(markerClass = UnstableApi.class)
public class DarkPlayerActivity extends Activity {
    private ExoPlayer player; private PlayerView view; private TextView info;
    private final Handler h = new Handler(Looper.getMainLooper());
    private JSONArray canais; private int idx = 0, fonte = 0;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        FrameLayout root = new FrameLayout(this); root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this); view.setKeepScreenOn(true);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        info = new TextView(this); info.setTextColor(Color.WHITE); info.setTextSize(22); info.setPadding(36, 22, 36, 22);
        info.setBackgroundColor(0xB0000000); info.setVisibility(View.GONE);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START); lp.setMargins(40, 40, 40, 40);
        root.addView(info, lp);
        setContentView(root);
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true).setConnectTimeoutMs(15000).setReadTimeoutMs(20000)
            .setUserAgent("Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36 Dark");
        player = new ExoPlayer.Builder(this).setMediaSourceFactory(new DefaultMediaSourceFactory(this).setDataSourceFactory(http)).build();
        view.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override public void onPlayerError(PlaybackException e) { proximaFonte(); }
        });
        abrirIntent(getIntent());
    }

    @Override protected void onNewIntent(android.content.Intent i) { super.onNewIntent(i); setIntent(i); abrirIntent(i); }

    private void abrirIntent(android.content.Intent i) {
        try { canais = new JSONArray(i.getStringExtra("canais")); } catch (Exception e) { canais = new JSONArray(); }
        idx = Math.max(0, Math.min(i.getIntExtra("index", 0), canais.length() - 1));
        tocar(idx, 0);
    }

    private JSONObject canal(int i) { return canais.optJSONObject(i); }

    private void tocar(int i, int f) {
        if (canais.length() == 0) { aviso("lista vazia"); return; }
        idx = (i % canais.length() + canais.length()) % canais.length(); fonte = f;
        JSONObject c = canal(idx); JSONArray urls = c.optJSONArray("urls");
        if (urls == null || urls.length() == 0) { aviso(c.optString("nome") + ": sem link"); return; }
        String url = urls.optString(Math.min(fonte, urls.length() - 1));
        player.setMediaItem(MediaItem.fromUri(Uri.parse(url)));
        player.prepare(); player.setPlayWhenReady(true);
        aviso((idx + 1) + "  " + c.optString("nome") + (urls.length() > 1 ? "   (fonte " + (fonte + 1) + "/" + urls.length() + ")" : ""));
    }

    private void proximaFonte() {
        JSONObject c = canal(idx); JSONArray urls = c == null ? null : c.optJSONArray("urls");
        if (urls != null && fonte + 1 < urls.length()) { tocar(idx, fonte + 1); return; }
        aviso("⚠ " + (c == null ? "canal" : c.optString("nome")) + " fora do ar agora — ▲▼ troca de canal");
    }

    private void aviso(String t) {
        info.setText(t); info.setVisibility(View.VISIBLE);
        h.removeCallbacksAndMessages(null); h.postDelayed(() -> info.setVisibility(View.GONE), 4000);
    }

    @Override
    public boolean onKeyDown(int k, KeyEvent e) {
        if (k == KeyEvent.KEYCODE_DPAD_UP || k == KeyEvent.KEYCODE_CHANNEL_UP || k == KeyEvent.KEYCODE_PAGE_UP) { tocar(idx - 1, 0); return true; }
        if (k == KeyEvent.KEYCODE_DPAD_DOWN || k == KeyEvent.KEYCODE_CHANNEL_DOWN || k == KeyEvent.KEYCODE_PAGE_DOWN) { tocar(idx + 1, 0); return true; }
        if (k == KeyEvent.KEYCODE_DPAD_RIGHT && !view.isControllerFullyVisible()) { JSONObject c = canal(idx); JSONArray u = c == null ? null : c.optJSONArray("urls"); if (u != null && u.length() > 1) tocar(idx, (fonte + 1) % u.length()); return true; }
        if (k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER) { view.showController(); JSONObject c = canal(idx); if (c != null) aviso((idx + 1) + "  " + c.optString("nome")); return true; }
        return super.onKeyDown(k, e);
    }

    @Override protected void onStop() { super.onStop(); if (player != null) player.pause(); }
    @Override protected void onStart() { super.onStart(); if (player != null) player.play(); }
    @Override protected void onDestroy() { h.removeCallbacksAndMessages(null); if (player != null) { player.release(); player = null; } super.onDestroy(); }
}
