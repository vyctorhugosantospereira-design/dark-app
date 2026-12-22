// 🎰 Site do Cassino do Dark no Cloudflare.
// O Cloudflare só faz a ponte: o bot (na Square) se conecta aqui por WebSocket e é ELE que decide tudo
// (saldo, sorteio, pagamento). O site pede, o bot responde. Nada de dinheiro mora aqui.
//
//  navegador ──HTTP/WebSocket──► este Worker ──► Durable Object "Mesa" ◄──WebSocket── bot do Dark
export default {
  async fetch(req, env) {
    const id = env.MESA.idFromName("principal");
    return env.MESA.get(id).fetch(req);
  },
};

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const SEG = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "frame-ancestors https://localhost http://127.0.0.1:47821" }; // só o app do Dark (celular e PC) pode abrir o site por dentro
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");

export class Mesa {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    this.pendentes = new Map(); // id → {ok, timer}
    this.seq = 0;
  }
  bot() { return this.ctx.getWebSockets("bot")[0] || null; }
  async paraBot(msg, espera = 15000) {
    const b = this.bot(); if (!b) return null;
    const id = `${Date.now().toString(36)}${(this.seq++).toString(36)}`;
    const p = new Promise(ok => { const timer = setTimeout(() => { this.pendentes.delete(id); ok(null); }, espera); this.pendentes.set(id, { ok, timer }); });
    try { b.send(JSON.stringify({ ...msg, id })); } catch (_) { return null; }
    return p;
  }

  async fetch(req) {
    const u = new URL(req.url), p = u.pathname;
    // ---- o bot se conecta aqui ----
    if (p === "/_bot") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("só websocket", { status: 426 });
      const k = u.searchParams.get("k") || "";
      const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k)));
      if (!this.env.BOT_KEY_HASH || h !== this.env.BOT_KEY_HASH) return new Response("não", { status: 403 });
      for (const velho of this.ctx.getWebSockets("bot")) try { velho.close(4000, "outro bot conectou"); } catch (_) {}
      const [cli, srv] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(srv, ["bot"]);
      // avisa o bot de quem já tá com o site aberto (ele perdeu a conta se reiniciou)
      setTimeout(() => { for (const ws of this.ctx.getWebSockets("site")) { const a = ws.deserializeAttachment(); if (a?.cid) try { srv.send(JSON.stringify({ t: "auth", cid: a.cid, tok: a.tok, tela: a.tela })); } catch (_) {} } }, 50);
      return new Response(null, { status: 101, webSocket: cli });
    }
    // ---- página ----
    if (req.method === "GET" && (p === "/" || p === "/index.html")) {
      const html = await this.ctx.storage.get("html");
      if (!html) return new Response("<!doctype html><meta charset=utf-8><body style='background:#0e0616;color:#fff;font:18px system-ui;text-align:center;padding:20vh 20px'>🕷️ O Dark ainda não conectou aqui. Tenta de novo em 1 minutinho.</body>", { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(html, { headers: { ...SEG, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } });
    }
    if (req.method === "GET" && p === "/arte.js") return new Response((await this.ctx.storage.get("arte")) || "window.ARTE={simb:{}}", { headers: { ...SEG, "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" } });
    if (p === "/favicon.ico" || p === "/icone.svg") return new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🎰</text></svg>`, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
    if (p === "/saude") return json({ ok: true, bot: !!this.bot() });
    // ---- ao vivo (WebSocket do navegador) ----
    if (p === "/api/ao-vivo") {
      if (req.headers.get("Upgrade") !== "websocket") return json({ erro: "só websocket" }, 426);
      const tok = u.searchParams.get("t") || "", tela = (u.searchParams.get("tela") || "menu").slice(0, 20);
      const [cli, srv] = Object.values(new WebSocketPair());
      const cid = crypto.randomUUID();
      this.ctx.acceptWebSocket(srv, ["site", `c:${cid}`]);
      srv.serializeAttachment({ cid, tok, tela });
      try { srv.send(JSON.stringify({ ev: "eu", d: { cid } })); } catch (_) {}
      const b = this.bot(); if (b) try { b.send(JSON.stringify({ t: "auth", cid, tok, tela })); } catch (_) {}
      else srv.send(JSON.stringify({ ev: "offline" }));
      return new Response(null, { status: 101, webSocket: cli });
    }
    // ---- 📱 ponte rápida do app: o pedido já vem criptografado com a chave da pessoa; aqui só passa adiante ----
    if (p === "/api/app") {
      const cors = r => { r.headers.set("Access-Control-Allow-Origin", "*"); return r; };
      if (req.method !== "POST") return cors(json({ erro: "só POST" }, 405));
      if (!this.bot()) return cors(json({ erro: "offline" }, 503));
      const t = await req.text(); if (t.length > 300000) return cors(json({ erro: "grande demais" }, 413));
      let c; try { c = JSON.parse(t); } catch (_) { return cors(json({ erro: "pedido inválido" }, 400)); }
      const r = await this.paraBot({ t: "req", path: p, body: { top: String(c.top || "").slice(0, 60), b: String(c.b || "") } });
      return cors(r ? json(r.json, r.status || 200) : json({ erro: "sem resposta" }, 504));
    }
    // ---- API (passa pro bot e devolve a resposta dele) ----
    if (p.startsWith("/api/")) {
      if (!this.bot()) return json({ erro: "o Dark tá offline agora, tenta daqui a pouco 🕷️" }, 503);
      const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      let corpo = null;
      if (req.method === "POST") { const t = await req.text(); if (t.length > 4096) return json({ erro: "grande demais" }, 413); try { corpo = JSON.parse(t || "{}"); } catch (_) { return json({ erro: "pedido inválido" }, 400); } }
      const r = await this.paraBot({ t: "req", tok, path: p, body: corpo });
      if (!r) return json({ erro: "o Dark não respondeu, tenta de novo" }, 504);
      return json(r.json, r.status || 200);
    }
    return json({ erro: "não achei" }, 404);
  }

  // ---- mensagens que chegam pelos WebSockets ----
  async webSocketMessage(ws, data) {
    const tags = this.ctx.getTags(ws);
    let m; try { m = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)); } catch (_) { return; }
    if (tags.includes("bot")) {
      if (m.t === "res") { const p = this.pendentes.get(m.id); if (p) { clearTimeout(p.timer); this.pendentes.delete(m.id); p.ok(m); } return; }
      if (m.t === "pagina") { if (m.html) await this.ctx.storage.put("html", m.html); if (m.arte) await this.ctx.storage.put("arte", m.arte); return; }
      if (m.t === "push") { // bot manda evento pra uma conexão (ou várias)
        for (const cid of [].concat(m.cid || [])) for (const s of this.ctx.getWebSockets(`c:${cid}`)) try { s.send(JSON.stringify({ ev: m.ev, d: m.d })); } catch (_) {}
        return;
      }
      if (m.t === "quem") { // o bot confirmou quem é essa aba (nome, foto e servidor) → libera transmitir/assistir
        for (const w of this.ctx.getWebSockets(`c:${m.cid}`)) { const a = w.deserializeAttachment() || {}; w.serializeAttachment({ ...a, nome: String(m.nome || "").slice(0, 40), av: m.av || null, gid: String(m.gid || "") }); try { w.send(JSON.stringify({ ev: "tx", d: this.transmissoes(String(m.gid || "")) })); } catch (_) {} }
        return;
      }
      if (m.t === "fechar") { for (const s of this.ctx.getWebSockets(`c:${m.cid}`)) try { s.close(4001, m.motivo || "tchau"); } catch (_) {} return; }
      return;
    }
    // navegador → "ping" e "tela" (em qual jogo a pessoa tá, pro painel de quem tá online); o resto é pela API
    if (m.t === "ping") try { ws.send(JSON.stringify({ ev: "pong" })); } catch (_) {}
    if (m.t === "tx_inicia" || m.t === "tx_para") {
      const a = ws.deserializeAttachment() || {}; if (!a.nome || !a.gid) return; // só quem o bot já confirmou
      ws.serializeAttachment({ ...a, tx: m.t === "tx_inicia" }); this.avisaTx(a.gid); return;
    }
    if (m.t === "rtc" && typeof m.para === "string") { // oferta/resposta/ICE entre quem transmite e quem assiste (mesmo servidor)
      const a = ws.deserializeAttachment() || {}; if (!a.nome || !a.gid) return;
      const txt = JSON.stringify(m.d ?? null); if (txt.length > 60000) return;
      for (const w of this.ctx.getWebSockets(`c:${m.para}`)) { const b = w.deserializeAttachment() || {}; if (b.gid !== a.gid) continue; try { w.send(`{"ev":"rtc","d":{"de":${JSON.stringify(a.cid)},"nome":${JSON.stringify(a.nome)},"d":${txt}}}`); } catch (_) {} }
      return;
    }
    if (m.t === "tela" && typeof m.tela === "string") {
      const a = ws.deserializeAttachment() || {}; const tela = m.tela.slice(0, 20); ws.serializeAttachment({ ...a, tela });
      const b = this.bot(); if (b && a.cid) try { b.send(JSON.stringify({ t: "tela", cid: a.cid, tela })); } catch (_) {}
    }
  }
  async webSocketClose(ws) {
    const tags = this.ctx.getTags(ws);
    if (tags.includes("site")) { const a0 = ws.deserializeAttachment(); if (a0?.tx) { ws.serializeAttachment({ ...a0, tx: false }); this.avisaTx(a0.gid); } }
    if (tags.includes("site")) { const a = ws.deserializeAttachment(); const b = this.bot(); if (b && a?.cid) try { b.send(JSON.stringify({ t: "saiu", cid: a.cid })); } catch (_) {} }
    if (tags.includes("bot")) for (const s of this.ctx.getWebSockets("site")) try { s.send(JSON.stringify({ ev: "offline" })); } catch (_) {}
  }
  async webSocketError(ws) { return this.webSocketClose(ws); }
  transmissoes(gid) { const l = []; for (const w of this.ctx.getWebSockets("site")) { const a = w.deserializeAttachment() || {}; if (a.tx && a.gid === gid && w.readyState !== 3) l.push({ cid: a.cid, nome: a.nome, av: a.av }); } return l; }
  avisaTx(gid) { const d = JSON.stringify({ ev: "tx", d: this.transmissoes(gid) }); for (const w of this.ctx.getWebSockets("site")) { const a = w.deserializeAttachment() || {}; if (a.gid === gid) try { w.send(d); } catch (_) {} } }
}
