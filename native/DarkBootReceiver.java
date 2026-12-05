package com.darkweaver.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

// Quando o celular liga (ou o app atualiza), religa a "ponte de casa" se ela estava ligada.
public class DarkBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent == null ? "" : String.valueOf(intent.getAction());
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        android.content.SharedPreferences p = ctx.getSharedPreferences("dark", Context.MODE_PRIVATE);
        if (p.getBoolean("push_ligado", false)) try { // 🔔 notificações com o app fechado
            Intent i = new Intent(ctx, DarkPushService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
        } catch (Exception ignored) {}
        if (!p.getBoolean("base_ligado", false)) return;
        try {
            Intent i = new Intent(ctx, DarkBaseService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
        } catch (Exception ignored) {}
    }
}
