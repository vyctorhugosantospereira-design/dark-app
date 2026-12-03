package com.darkweaver.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

// Lê um addon .zip só na memória (não grava nada no aparelho): devolve os arquivos de texto (nome → conteúdo).
// Limites pra zip malicioso não travar o celular: 300 arquivos, 3 MB por arquivo, 12 MB no total.
public class DarkZip {
    public static final int MAX_ARQ = 300, MAX_UM = 3 * 1024 * 1024, MAX_TOTAL = 12 * 1024 * 1024;
    private static final String[] TEXTO = { ".json", ".m3u", ".m3u8", ".txt", ".xml", ".py", ".md" };

    public static Map<String, String> ler(InputStream in) throws Exception {
        Map<String, String> out = new LinkedHashMap<>();
        int total = 0, n = 0;
        try (ZipInputStream z = new ZipInputStream(in)) {
            ZipEntry e; byte[] buf = new byte[16384];
            while ((e = z.getNextEntry()) != null) {
                if (++n > MAX_ARQ) throw new Exception("zip com arquivos demais");
                String nome = e.getName().replace('\\', '/');
                while (nome.startsWith("/")) nome = nome.substring(1);
                if (e.isDirectory() || nome.isEmpty() || nome.contains("..")) continue;
                String low = nome.toLowerCase();
                boolean texto = false; for (String t : TEXTO) if (low.endsWith(t)) texto = true;
                if (!texto) { out.put(nome, null); continue; } // só registra que existe (ícone, .pyc…)
                ByteArrayOutputStream bo = new ByteArrayOutputStream(); int r;
                while ((r = z.read(buf)) > 0) {
                    bo.write(buf, 0, r); total += r;
                    if (bo.size() > MAX_UM) throw new Exception("arquivo grande demais no zip: " + nome);
                    if (total > MAX_TOTAL) throw new Exception("zip grande demais");
                }
                out.put(nome, new String(bo.toByteArray(), StandardCharsets.UTF_8));
            }
        }
        if (n == 0) throw new Exception("isso não é um .zip válido");
        return out;
    }
}
