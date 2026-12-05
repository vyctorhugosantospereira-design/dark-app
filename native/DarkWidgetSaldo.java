package com.darkweaver.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

// widget 💰 saldo (os dados vêm do mesmo pedido do widget grande — DarkWidget)
public class DarkWidgetSaldo extends AppWidgetProvider {
    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        DarkWidget.desenhar(ctx, null);
        DarkWidget.buscar(ctx, "widget", goAsync());
    }
    @Override public void onEnabled(Context ctx) { DarkWidget.agendar(ctx, true); }
}
