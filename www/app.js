"use strict";
// App do Dark — conversa com o bot pela ponte criptografada (mesmo protocolo do app-ponte.js do bot).
const $ = s => document.querySelector(s);
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = buf => { let s = ""; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = s => { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

// ================= PONTE =================
const Ponte = {
  key: null, relay: null, T: null, es: null, pending: new Map(), lastRx: 0,
  async setup(code) {
    if (this.key && this.codigo === String(code).trim().replace(/\s+/g, "")) return; // já conectado com esse código
    const m = /^dark1\.([A-Za-z0-9_-]{40,})\.([A-Za-z0-9_-]+)$/.exec(String(code).trim().replace(/\s+/g, ""));
    if (!m) throw new Error("código inválido");
    const raw = unb64u(m[1]); if (raw.length !== 32) throw new Error("código inválido");
    this.keyB64 = m[1];
    this.relay = dec.decode(unb64u(m[2])).replace(/\/+$/, "");
    this.key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", concat(enc.encode("dark-app-v1:"), raw)))).map(x => x.toString(16).padStart(2, "0")).join("");
    this.T = { cmd: `dark_${h.slice(0, 22)}_c`, res: `dark_${h.slice(22, 44)}_r` };
    this.codigo = String(code).trim().replace(/\s+/g, "");
    this.listen();
  },
  async seal(obj, aad) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = obj instanceof Uint8Array ? obj : enc.encode(JSON.stringify(obj));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, this.key, data));
    return concat(iv, ct);
  },
  async open(bytes, aad) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: enc.encode(aad) }, this.key, bytes.subarray(12));
    return JSON.parse(dec.decode(pt));
  },
  // escuta as respostas. Se cair, reconecta com ESPERA crescente (5s → 60s): reconectar rápido demais
  // gasta o limite do correio grátis e trava tudo em "muitos pedidos".
  listen() {
    try { this.es?.close(); } catch (_) {}
    clearTimeout(this.esTimer);
    const since = this.lastId || String(Math.floor(Date.now() / 1000) - 30);
    const es = new EventSource(`${this.relay}/${this.T.res}/sse?since=${since}`);
    this.es = es;
    es.onopen = () => { setConn(true); this.esBack = 0; };
    es.onerror = () => {
      setConn(false);
      if (this.es !== es) return;
      try { es.close(); } catch (_) {}
      this.esBack = Math.min(60000, (this.esBack || 2500) * 2);
      this.esTimer = setTimeout(() => { if (this.es === es) this.listen(); }, this.esBack);
    };
    es.onmessage = async ev => {
      this.lastRx = Date.now(); setConn(true); this.esBack = 0;
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.id && m.event === "message") this.lastId = m.id;
      if (m.event && m.event !== "message") return;
      let res;
      try {
        if (m.attachment?.url) { const r = await fetch(m.attachment.url); res = await this.open(new Uint8Array(await r.arrayBuffer()), this.T.res); }
        else res = await this.open(unb64u(m.message), this.T.res);
      } catch (_) { return; }
      if (res.push) { onPush(res.push); return; }
      this.entrega(res);
    };
  },
  entrega(res) {
    const p = this.pending.get(res.id); if (!p) return;
    this.pending.delete(res.id); clearTimeout(p.timer);
    res.ok ? p.ok(res.data) : p.no(new Error(res.error || "erro"));
  },
  site: String(window.DARK_SITE || "https://cassino-do-dark.vyctorhugosantospereira.workers.dev"),
  async rapido(body) {
    try {
      const r = await fetch(this.site + "/api/app", { method: "POST", body: JSON.stringify({ top: this.T.cmd, b: body }) });
      if (r.status === 504) return "depois";
      if (!r.ok) { this.rapidoDesligado = Date.now() + 60000; return null; }
      const j = await r.json(); if (j.depois) return "depois"; if (!j.b) { this.rapidoDesligado = Date.now() + 60000; return null; }
      const res = await this.open(unb64u(j.b), this.T.res); this.lastRx = Date.now(); setConn(true); return res;
    } catch (_) { this.rapidoDesligado = Date.now() + 60000; return null; }
  },
  // 🪣 fila: até 40 pedidos seguidos, depois 1 a cada 2 s (o ntfy grátis aceita ~60 de vez e 1 a cada 5 s; se passar, espera e tenta de novo)
  fichas: 40, fichasEm: 0,
  async vez() {
    for (;;) {
      const agora = Date.now(); if (!this.fichasEm) this.fichasEm = agora;
      this.fichas = Math.min(40, this.fichas + (agora - this.fichasEm) / 2000); this.fichasEm = agora;
      if (this.fichas >= 1) { this.fichas -= 1; return; }
      await new Promise(ok => setTimeout(ok, (1 - this.fichas) * 2000 + 50));
    }
  },
  async send(op, args = {}, { timeout = 60000 } = {}) {
    if (!this.key) throw new Error("não conectado");
    const id = b64u(crypto.getRandomValues(new Uint8Array(9)));
    const sealed = await this.seal({ id, op, args, ts: Date.now(), v: 1 }, this.T.cmd);
    const body = b64u(sealed);
    const wait = new Promise((ok, no) => { const timer = setTimeout(() => { this.pending.delete(id); no(new Error("o Dark não respondeu (tá ligado?)")); }, timeout + 90000); this.pending.set(id, { ok, no, timer }); });
    wait.catch(() => {});
    let r;
    // ⚡ primeiro tenta o caminho rápido (site do Dark no Cloudflare): resposta na hora e sem limite de pedidos. Se não der, vai pelo correio.
    if (body.length < 250000 && Date.now() > (this.rapidoDesligado || 0)) {
      const rr = await this.rapido(body);
      if (rr === "depois") { const p = this.pending.get(id); if (p) { clearTimeout(p.timer); p.timer = setTimeout(() => { this.pending.delete(id); p.no(new Error("o Dark não respondeu (tá ligado?)")); }, timeout); } return wait; }
      if (rr) { this.entrega(rr); return wait; }
    }
    for (let tent = 0; tent < 5; tent++) {
      await this.vez(); // não estoura o limite do correio (fila de pedidos)
      try {
        r = body.length <= 3500
          ? await fetch(`${this.relay}/${this.T.cmd}`, { method: "POST", body })
          : await fetch(`${this.relay}/${this.T.cmd}`, { method: "PUT", body: sealed, headers: { Filename: "c.bin", "X-Message": "att" } });
      } catch (e) { r = { ok: false, status: 0 }; }
      if (r.status !== 429) break;
      // correio cheio: espera e tenta de novo sozinho (em vez de dar erro na hora)
      this.fichas = 0; if (tent === 0 && typeof toast === "function") toast("⏳ o correio tá cheio, tentando de novo…", 4000);
      await new Promise(ok => setTimeout(ok, [6000, 10000, 15000, 20000, 25000][tent]));
    }
    { const p = this.pending.get(id); if (p && r.ok) { clearTimeout(p.timer); p.timer = setTimeout(() => { this.pending.delete(id); p.no(new Error("o Dark não respondeu (tá ligado?)")); }, timeout); } } // conta o tempo depois que o pedido saiu
    if (!r.ok) {
      const p = this.pending.get(id); if (p) { clearTimeout(p.timer); this.pending.delete(id); }
      throw new Error(r.status === 429 ? "muitos pedidos, espera uns segundos" : r.status ? `falha no envio (${r.status})` : "sem internet");
    }
    return wait;
  },
};

// ================= CELULAR (plugins nativos) =================
const N = {
  on: () => !!window.Capacitor?.isNativePlatform?.(),
  call: (plugin, method, opts = {}) => window.Capacitor.nativePromise(plugin, method, opts),
};
async function falar(text) {
  if (store.get("dark_falar") !== "1" || !text) return;
  const t = String(text).replace(/<[@#:][^>]*>/g, "").replace(/https?:\/\/\S+/g, "link").replace(/[*_`~>#]/g, "").replace(/\p{Extended_Pictographic}/gu, "").trim();
  if (!t) return;
  try { if (N.on()) await N.call("TextToSpeech", "speak", { text: t, lang: "pt-BR", rate: 1.0, pitch: 1.0, volume: 1.0, category: "ambient", queueStrategy: 0 }); else if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(t); u.lang = "pt-BR"; speechSynthesis.speak(u); } } catch (_) {}
}
// comandos do celular que o bot mandou executar (alarme, abrir app, lanterna, bateria)
async function runPhone(list) {
  const out = [];
  for (const a of list || []) {
    try {
      if (!N.on()) { out.push(`(no celular: ${a.tipo})`); continue; }
      if (a.tipo === "alarme") { const r = await N.call("DarkNative", "alarme", { at: a.at, texto: a.texto }); out.push(`⏰ alarme pras ${String(r.hora).padStart(2, "0")}:${String(r.minuto).padStart(2, "0")}`); }
      else if (a.tipo === "abrir") await N.call("DarkNative", "abrirApp", { nome: a.nome });
      else if (a.tipo === "lanterna") await N.call("DarkNative", "lanterna", { on: !!a.on });
      else if (a.tipo === "wol") { await N.call("DarkNative", "ligarPC", { mac: a.mac }); out.push("📡 sinal enviado pro PC"); }
      else if (a.tipo === "tv") { const r = await TVI.porNome(a.canal); out.push(r); }
      else if (a.tipo === "bateria") { const r = await N.call("DarkNative", "bateria"); out.push(`🔋 ${r.nivel}%${r.carregando ? " (carregando)" : ""}`); }
    } catch (e) { out.push("❌ " + (e.message || e)); }
  }
  return out;
}
async function notificar(id, title, body, at = Date.now() + 1500) {
  if (!N.on()) return;
  try { await N.call("LocalNotifications", "schedule", { notifications: [{ id, title, body, schedule: { at: new Date(at).toISOString(), allowWhileIdle: true } }] }); } catch (_) {}
}
function onPush(p) {
  toast(`${p.title}: ${p.body}`, 6000);
  if (!pushLigado) notificar(Math.floor(Math.random() * 1e9), p.title, p.body); // com o serviço ligado, ele é que mostra
  if (!p.acao && !p.tag) falar(`${p.title}. ${p.body}`); // só lembrete é falado em voz alta
  if (tab === "painel") loadLembretes(); if (tab === "coins" && p.acao === "daily") loadCoins();
}

// ================= UI =================
const toast = (t, ms = 2600) => { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), ms); };
function setConn(on) { $("#connDot").className = "dot " + (on ? "on" : "off"); $("#connTxt").textContent = on ? "conectado" : "sem conexão"; }
const store = { get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} }, del: k => { try { localStorage.removeItem(k); } catch (_) {} } };
const fmtUp = ms => { const m = Math.floor(ms / 60000); return m < 60 ? `${m}min` : m < 1440 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${Math.floor(m / 1440)}d`; };
const fmtT = ms => { const s = Math.floor((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function busy(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { toast("❌ " + e.message); throw e; } finally { if (btn) btn.disabled = false; } }
const NOTE = `<svg width="30" height="30" viewBox="0 0 24 24" fill="#8b5cf6"><path d="M9 3v10.6A4 4 0 1 0 11 17V7h6V3z"/></svg>`;

let tab = "painel"; var filaD = null;
function go(t) {
  tab = t;
  document.querySelectorAll("main>section").forEach(s => s.classList.toggle("hidden", s.dataset.tab !== t));
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("sel", b.dataset.go === t));
  if (t === "painel") { loadStatus(); loadNotif(); loadResumo(); loadRot(); } if (t === "coins") loadCoins(); if (t === "galera") gAbrir(gAba); if (t === "casa") { loadPC(); loadJogos(); loadCasa(); baseStatus(); } if (t === "musica") loadMusic(); if (t === "tv") TVI.abrir(); if (t === "servidor") loadChannels(); if (typeof abriuAba === "function") abriuAba(t);
  if (t === "chat") setTimeout(() => $("#main").scrollTop = 1e9, 50);
}
document.querySelectorAll("nav button").forEach(b => b.onclick = () => go(b.dataset.go));

// ---------- painel ----------
async function loadStatus() {
  try {
    const s = await Ponte.send("status", {}, { timeout: 25000 });
    document.body.classList.toggle("naoAdm", !s.perm?.admin); document.body.classList.toggle("naoStaff", !(s.perm && s.perm.staff));
    $("#botName").textContent = s.bot || "Dark";
    if (s.avatar) $("#botAvatar").innerHTML = `<img src="${esc(s.avatar)}" alt="">`;
    $("#sPing").textContent = s.ping >= 0 ? s.ping + "ms" : "–"; $("#sUp").textContent = fmtUp(s.uptime); $("#sRam").textContent = s.ramMB + "MB";
    $("#sServer").textContent = s.server ? `${s.server.name} • ${s.server.members} membros${s.voice ? " • na call " + s.voice : ""}` : "";
    $("#iaList").innerHTML = (s.ia || []).map(x => `<div><span style="flex:1">${esc(x.label)}</span><label class="switch"><input type="checkbox" data-g="${esc(x.guildId)}" ${x.on ? "checked" : ""}><i></i></label></div>`).join("") || `<div class="muted">sem servidores</div>`;
    $("#iaList").querySelectorAll("input").forEach(i => i.onchange = () => busy(null, async () => { await Ponte.send("ia", { guildId: i.dataset.g, on: i.checked }); toast(i.checked ? "🟢 IA ligada" : "🔴 IA desligada"); }).catch(() => { i.checked = !i.checked; }));
    renderMini(s.music);
  } catch (e) { toast("❌ " + e.message); }
  loadLembretes();
  escutaStatus();
}
// ---------- lembretes (agenda notificação no celular) ----------
const fmtWhen = at => new Date(at).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
async function loadLembretes(quiet) {
  try {
    const r = await Ponte.send("lembretes", {}, { timeout: 25000 });
    $("#lembList").innerHTML = r.lista.map(l => `<div><span style="flex:1">${l.alarme ? "⏰" : "🔔"} <b>${esc(fmtWhen(l.at))}</b><br><span class="muted">${esc(l.texto)}</span></span><button class="btn" data-del="${l.id}">🗑️</button></div>`).join("") || `<div class="muted">nenhum lembrete</div>`;
    $("#lembList").querySelectorAll("[data-del]").forEach(b => b.onclick = () => busy(b, async () => { await Ponte.send("lembreteApagar", { id: Number(b.dataset.del) }); if (N.on()) N.call("LocalNotifications", "cancel", { notifications: [{ id: 700000 + Number(b.dataset.del) }] }).catch(() => {}); loadLembretes(); }).catch(() => {}));
    // agenda no celular (funciona até com o app fechado)
    if (N.on()) {
      await N.call("LocalNotifications", "requestPermissions").catch(() => {});
      const notifs = r.lista.filter(l => l.at > Date.now()).map(l => ({ id: 700000 + l.id, title: l.alarme ? "⏰ ACORDA!" : "⏰ Lembrete do Dark", body: l.texto, schedule: { at: new Date(l.at).toISOString(), allowWhileIdle: true } }));
      if (notifs.length) await N.call("LocalNotifications", "schedule", { notifications: notifs }).catch(() => {});
    }
  } catch (e) { if (!quiet) $("#lembList").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
// ---------- ajustes: responder falando / sempre escutando ----------
$("#optFalar").checked = store.get("dark_falar") === "1";
$("#optFalar").onchange = () => { store.set("dark_falar", $("#optFalar").checked ? "1" : "0"); if ($("#optFalar").checked) falar("beleza, agora eu respondo falando"); };
async function escutaStatus() {
  if (!N.on()) { $("#escutaTxt").textContent = "só funciona no app instalado no celular"; return; }
  try { const r = await N.call("DarkNative", "escutaStatus"); $("#optEscuta").checked = !!r.ligado; $("#escutaTxt").innerHTML = r.ligado ? `<span class="listening">● escutando</span>${r.ouvido ? " — ouvi: " + esc(r.ouvido) : ""}` : "fala \"Dark\" ou \"Jarvis\" e o pedido, mesmo com a tela desligada"; } catch (_) {}
}
$("#optEscuta").onchange = async () => {
  const on = $("#optEscuta").checked;
  if (!N.on()) { $("#optEscuta").checked = false; return toast("isso só funciona no app instalado no celular"); }
  try {
    if (on) { await N.call("DarkNative", "escutaIniciar", { relay: Ponte.relay, key: Ponte.keyB64, cmd: Ponte.T.cmd, res: Ponte.T.res, palavras: "dark,jarvis,darkweaver,darque,dárque", falar: true }); toast("👂 agora é só chamar: \"Dark, ...\" ou \"Jarvis, ...\"", 4000); }
    else { await N.call("DarkNative", "escutaParar"); toast("escuta desligada"); }
  } catch (e) { $("#optEscuta").checked = !on; toast("❌ " + (e.message || e)); }
  setTimeout(escutaStatus, 800);
};
function renderMini(m) { $("#miniNp").innerHTML = m?.current ? `<b>${esc(m.current.title)}</b><br><span class="muted">${esc(m.current.author)}${m.paused ? " • pausado" : ""}</span>` : `<span class="muted">nada tocando</span>`; }
$("#logBtn").onclick = () => busy($("#logBtn"), async () => {
  const r = await Ponte.send("logs", { n: 150, filtro: $("#logFilter").value });
  const el = $("#logs");
  el.innerHTML = r.lines.map(l => `<div class="${l.l === "error" ? "e" : l.l === "warn" ? "w" : ""}">${new Date(l.t).toLocaleTimeString("pt-BR")} ${esc(l.m)}</div>`).join("") || "sem logs";
  el.scrollTop = 1e9;
}).catch(() => {});
$("#stopBtn").onclick = () => { if (!confirm("DESLIGAR o Dark?\n\nEle sai do ar e só volta quando alguém ligar de novo pelo painel da Square.")) return; busy($("#stopBtn"), async () => { await Ponte.send("desligar"); toast("⏻ desligando o Dark…", 5000); }).catch(() => {}); };
$("#restartBtn").onclick = () => { if (!confirm("Reiniciar o Dark agora?")) return; busy($("#restartBtn"), async () => { const r = await Ponte.send("reiniciar"); toast(r.como === "square" ? "🔄 reiniciando pela Square…" : "🔄 reiniciando…", 4000); }).catch(() => {}); };
$("#unpairBtn").onclick = () => { if (!confirm("Desconectar este celular do Dark?")) return; store.del("dark_code"); location.reload(); };
$("#refreshBtn").onclick = () => go(tab);

// ---------- chat ----------
const hist = (() => { try { return JSON.parse(store.get("dark_chat") || "[]"); } catch (_) { return []; } })();
function bubble(who, text) {
  const d = document.createElement("div"); d.className = "b " + who; d.textContent = text;
  $("#msgs").appendChild(d); $("#main").scrollTop = 1e9; return d;
}
function saveHist(who, text) { hist.push({ who, text, t: Date.now() }); while (hist.length > 80) hist.shift(); store.set("dark_chat", JSON.stringify(hist)); }
hist.forEach(h => bubble(h.who, h.text));
if (!hist.length) bubble("sys", "fala com o Dark por aqui — ele lembra de tudo igual no Discord e faz o que você mandar. segura o 🎤 pra mandar áudio");
async function talk(payload, shown) {
  if (shown) { bubble("me", shown); saveHist("me", shown); }
  const t = document.createElement("div"); t.className = "b dk typing"; t.innerHTML = "<span></span><span></span><span></span>"; $("#msgs").appendChild(t); $("#main").scrollTop = 1e9;
  try {
    const r = await Ponte.send("chat", payload, { timeout: 90000 });
    t.remove();
    if (r.heard) { bubble("me", "🎤 " + r.heard); saveHist("me", "🎤 " + r.heard); }
    const extra = await runPhone(r.phone);
    const txt = [r.reply, ...extra].join("\n");
    bubble("dk", txt); saveHist("dk", txt); falar(txt); carroMostra(txt);
    if ((r.phone || []).length || /⏰/.test(r.reply)) loadLembretes(true);
  } catch (e) { t.remove(); bubble("sys", "❌ " + e.message); }
}
function sendText() { const v = $("#chatIn").value.trim(); if (!v) return; $("#chatIn").value = ""; talk({ text: v }, v); }
$("#sendBtn").onclick = sendText;
$("#chatIn").onkeydown = e => { if (e.key === "Enter") sendText(); };
let rec = null, chunks = [], recStart = 0;
async function startRec(e) {
  e.preventDefault();
  if (rec) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find(m => window.MediaRecorder?.isTypeSupported?.(m)) || "";
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : {}); chunks = []; recStart = Date.now();
    rec.ondataavailable = ev => ev.data.size && chunks.push(ev.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const type = (rec.mimeType || "audio/webm").split(";")[0]; rec = null; $("#micBtn").classList.remove("rec");
      if (Date.now() - recStart < 600) return toast("segura o botão enquanto fala");
      const blob = new Blob(chunks, { type });
      if (blob.size > 9e6) return toast("áudio muito grande");
      talk({ audio: b64u(await blob.arrayBuffer()), mime: type }, null);
    };
    rec.start(); $("#micBtn").classList.add("rec");
  } catch (err) { rec = null; toast("❌ sem microfone: " + err.message); }
}
function stopRec(e) { e?.preventDefault?.(); if (rec && rec.state === "recording") rec.stop(); }
$("#micBtn").addEventListener("pointerdown", startRec);
["pointerup", "pointerleave", "pointercancel"].forEach(ev => $("#micBtn").addEventListener(ev, stopRec));

// ---------- casa ----------
const ICON = { luz: "💡", tomada: "🔌", interruptor: "🎚️", ventilador: "🌀", ar: "❄️", cena: "🎬", rotina: "⚙️", cortina: "🪟", "tv/som": "📺", fechadura: "🔒" };
async function loadCasa() {
  try {
    const r = await Ponte.send("casaLista", {}, { timeout: 30000 });
    if (!r.conectada) { $("#casaList").innerHTML = `<div class="muted">você ainda não conectou sua casa. escolhe abaixo como conectar 👇</div>`; return; }
    $("#casaList").innerHTML = (r.aparelhos.map(d => `<div class="dev ${d.on ? "on" : ""}" data-k="${esc(d.key)}"><div class="ic">${ICON[d.tipo] || "🔘"}</div><div style="flex:1;min-width:0"><b>${esc(d.nome)}</b><div class="muted">${esc(d.tipo)} • ${esc(d.prov)}${d.brilho != null ? ` • ${d.brilho}%` : ""}</div>${d.brilho != null ? `<input type="range" min="1" max="100" value="${d.brilho || 50}" data-b="${esc(d.nome)}">` : ""}</div>${/cena|rotina/.test(d.tipo) ? `<button class="btn" data-run="${esc(d.nome)}">▶</button>` : `<label class="switch"><input type="checkbox" data-sw="${esc(d.nome)}" ${d.on ? "checked" : ""}><i></i></label>`}</div>`).join("") || `<div class="muted">nenhum aparelho encontrado</div>`) + (r.erros?.length ? `<div class="muted" style="margin-top:8px">❌ ${esc(r.erros.join(" • "))}</div>` : "");
    $("#casaList").querySelectorAll("[data-sw]").forEach(i => i.onchange = () => casaSet(i.dataset.sw, i.checked ? "ligar" : "desligar").then(() => i.closest(".dev").classList.toggle("on", i.checked)).catch(() => { i.checked = !i.checked; }));
    $("#casaList").querySelectorAll("[data-b]").forEach(i => i.onchange = () => casaSet(i.dataset.b, "brilho", Number(i.value)).catch(() => {}));
    $("#casaList").querySelectorAll("[data-run]").forEach(b => b.onclick = () => casaSet(b.dataset.run, "ligar").catch(() => {}));
  } catch (e) { $("#casaList").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
async function casaSet(nome, acao, valor) { const r = await Ponte.send("casaSet", { nome, acao, valor }, { timeout: 30000 }); toast(r.msg, 3000); if (/❌|não achei/.test(r.msg)) throw new Error(r.msg); }
let ct = "tuya";
document.querySelectorAll("[data-ct]").forEach(b => b.onclick = () => { ct = b.dataset.ct; document.querySelectorAll("[data-ct]").forEach(x => x.classList.toggle("sel", x === b)); document.querySelectorAll("[data-cf]").forEach(f => f.classList.toggle("hidden", f.dataset.cf !== ct)); });
$("#casaConnBtn").onclick = () => busy($("#casaConnBtn"), async () => {
  const a = ct === "tuya" ? { id: $("#tuyaId").value.trim(), secret: $("#tuyaSecret").value.trim(), region: $("#tuyaReg").value }
    : ct === "ha" ? { url: $("#haUrl").value.trim(), token: $("#haTok").value.trim() }
    : { nome: $("#lkNome").value.trim(), on: $("#lkOn").value.trim(), off: $("#lkOff").value.trim() || null };
  if (Object.entries(a).some(([k, v]) => k !== "off" && !v)) return toast("preenche os campos");
  const r = await Ponte.send("casaConectar", { tipo: ct, a }, { timeout: 40000 });
  toast(r.erros?.length ? "⚠️ salvei, mas: " + r.erros.join(" • ") : `✅ conectado! ${r.aparelhos} aparelho(s)`, 5000);
  document.querySelectorAll("#casaConn input").forEach(i => i.value = "");
  loadCasa();
}).catch(() => {});

// ---------- PC ----------
let pcApps = [];
async function loadPC() {
  try {
    const r = await Ponte.send("pcInfo", {}, { timeout: 25000 }); const i = r.info;
    if (!i) { $("#pcInfo").innerHTML = `ainda não tem o DarkPC no teu PC. manda <b>!pc</b> no privado do Dark e segue o passo a passo`; $("#pcBtns").style.opacity = .5; return; }
    $("#pcBtns").style.opacity = 1;
    $("#pcInfo").innerHTML = `${i.online ? '<span class="listening">● ligado</span>' : "⚫ desligado"}${i.nome ? " • " + esc(i.nome) : ""}${i.travado ? " • 🔒 travado" : ""}`;
    pcApps = i.apps || []; renderPcApps(); renderBase(i);
    if (i.online && !pcApps.length) pcAcao("apps", "", true);
  } catch (e) { $("#pcInfo").textContent = "❌ " + e.message; }
}
function renderPcApps() {
  $("#pcApps").innerHTML = pcApps.map(a => `<option value="${esc(a)}">`).join("");
  const fav = ["Steam", "Discord", "Google Chrome", "Spotify", "Epic Games Launcher", "Roblox Player", "Valorant", "Riot Client", "OBS Studio", "Visual Studio Code"].filter(f => pcApps.some(a => a.toLowerCase() === f.toLowerCase()));
  $("#pcChips").innerHTML = (fav.length ? fav : pcApps.slice(0, 8)).map(a => `<button class="chip" data-app="${esc(a)}">${esc(a)}</button>`).join("");
  $("#pcChips").querySelectorAll("[data-app]").forEach(b => b.onclick = () => pcAcao("abrir", b.dataset.app));
}
async function pcAcao(acao, arg = "", quiet = false) {
  if (["desligar", "reiniciar"].includes(acao) && !confirm(acao === "desligar" ? "Desligar o PC?" : "Reiniciar o PC?")) return;
  try {
    const r = await Ponte.send("pcAcao", { acao, arg }, { timeout: 40000 });
    if (r.apps) { pcApps = r.apps; renderPcApps(); }
    const extra = await runPhone(r.phone);
    if (!quiet) toast([r.reply, ...extra].join(" • "), 4500);
    if (r.info) renderBase(r.info);
    if (r.info) $("#pcInfo").innerHTML = `${r.info.online ? '<span class="listening">● ligado</span>' : "⚫ desligado"}${r.info.nome ? " • " + esc(r.info.nome) : ""}${r.info.travado ? " • 🔒 travado" : ""}`;
  } catch (e) { if (!quiet) toast("❌ " + e.message); }
}
// 📡 ponte de casa: este celular fica em casa e manda o sinal de ligar quando você pede de longe
function renderBase(i) {
  if (!i) return;
  const meios = [i.base ? `📡 celular de casa online${i.baseNome ? " (" + esc(i.baseNome) + ")" : ""}` : "📡 nenhum celular de casa online", i.tomada ? `🔌 tomada: ${esc(i.tomada)}` : ""].filter(Boolean);
  $("#baseInfo").innerHTML = `Ligar de longe: ${meios.join(" • ")}${!i.base && !i.tomada ? " — usa um celular velho aqui embaixo, ou uma tomada inteligente/Alexa com <b>!pc tomada</b>" : ""}`;
}
async function baseStatus() {
  if (!N.on()) { $("#baseTxt").textContent = "só funciona no app instalado no celular"; return; }
  try { const r = await N.call("DarkNative", "baseStatus"); $("#optBase").checked = !!(r.ligado || r.salvo); $("#baseTxt").innerHTML = r.ligado ? `<span class="listening">● este celular é a ponte de casa</span>${r.conectado ? "" : " (reconectando…)"}${r.ultimoSinal ? " — último sinal " + new Date(r.ultimoSinal).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : ""}` : "liga isso num celular que fica em casa (Wi-Fi + carregador): aí dá pra ligar o PC de qualquer lugar"; } catch (_) {}
}
$("#optBase").onchange = async () => {
  const on = $("#optBase").checked;
  if (!N.on()) { $("#optBase").checked = false; return toast("isso só funciona no app instalado no celular"); }
  try {
    if (on) {
      const r = await Ponte.send("pcBase", {}, { timeout: 25000 });
      await N.call("DarkNative", "baseIniciar", { relay: r.base.relay, key: r.base.key, cmd: r.base.cmd, res: r.base.res });
      toast("📡 pronto! deixa este celular em casa, no Wi-Fi e no carregador. se aparecer, permite rodar sem economia de bateria", 6000);
    } else { await N.call("DarkNative", "baseParar"); toast("ponte de casa desligada"); }
  } catch (e) { $("#optBase").checked = !on; toast("❌ " + (e.message || e)); }
  setTimeout(() => { baseStatus(); loadPC(); }, 2500);
};
document.querySelectorAll("[data-pc]").forEach(b => b.onclick = () => pcAcao(b.dataset.pc));
$("#pcAbrir").onclick = () => { const v = $("#pcApp").value.trim(); if (v) pcAcao("abrir", v); };
$("#pcFechar").onclick = () => { const v = $("#pcApp").value.trim(); if (v) pcAcao("fechar", v); };
$("#pcApp").onkeydown = e => { if (e.key === "Enter") $("#pcAbrir").click(); };

// ---------- 🎮 jogar (rotina: liga o PC se precisar e abre o jogo) ----------
let jogosD = null, jogarEditando = false;
function renderJogos() {
  const d = jogosD; if (!d) return;
  if (d.semPC) { $("#jogarInfo").innerHTML = "instala o DarkPC primeiro: manda <b>!pc</b> no privado do Dark"; $("#jogarChips").innerHTML = ""; return; }
  $("#jogarInfo").innerHTML = d.online ? '<span class="listening">● PC ligado</span> — toca no jogo pra abrir' : "⚫ PC desligado — toca no jogo que eu ligo o PC e abro sozinho";
  const ult = d.ultimo ? (d.favoritos.find(j => j.alvo === d.ultimo) || { nome: d.ultimo }).nome : "";
  $("#jogarUlt").disabled = !ult; $("#jogarUlt").textContent = ult ? "↩️ " + ult : "↩️ Jogar o último";
  $("#jogarEdit").textContent = jogarEditando ? "✔️ Pronto" : "✏️ Editar";
  $("#jogarChips").innerHTML = d.favoritos.length ? d.favoritos.map((j, i) => `<button class="chip" data-j="${i}">${jogarEditando ? "✕ " : "🎮 "}${esc(j.nome)}</button>`).join("") : `<span class="muted">ainda sem jogos salvos — digita o nome aqui embaixo e toca na ⭐</span>`;
  $("#jogarChips").querySelectorAll("[data-j]").forEach(b => b.onclick = () => { const j = d.favoritos[+b.dataset.j]; jogarEditando ? jogoSalvar(j.nome, "", true) : jogar(j.nome); });
  if (d.apps && d.apps.length) { pcApps = d.apps; renderPcApps(); }
}
async function loadJogos() { try { jogosD = await Ponte.send("jogos", {}, { timeout: 30000 }); renderJogos(); } catch (e) { $("#jogarInfo").textContent = "❌ " + e.message; } }
async function jogar(nome) {
  if (!nome) return; toast("🎮 " + nome + "…", 2500);
  try { const r = await Ponte.send("jogar", { jogo: nome }, { timeout: 45000 }); const extra = await runPhone(r.phone); toast([r.reply.replace(/\*\*/g, ""), ...extra].join(" • "), 6000); if (r.jogos) { jogosD = r.jogos; renderJogos(); } }
  catch (e) { toast("❌ " + e.message); }
}
async function jogoSalvar(nome, alvo = "", remover = false) {
  try { jogosD = await Ponte.send("jogoSalvar", { nome, alvo, remover }, { timeout: 25000 }); renderJogos(); toast(remover ? "🗑️ tirei " + nome : "⭐ salvei " + nome); } catch (e) { toast("❌ " + e.message); }
}
$("#jogarBtn").onclick = () => { const v = $("#jogarIn").value.trim(); if (v) jogar(v); };
$("#jogarIn").onkeydown = e => { if (e.key === "Enter") $("#jogarBtn").click(); };
$("#jogarSalvar").onclick = () => { const v = $("#jogarIn").value.trim(); if (!v) return toast("digita o nome do jogo (ou escolhe da lista do PC)"); const [nome, alvo] = v.split(/\s*=\s*/); jogoSalvar(nome, alvo || ""); $("#jogarIn").value = ""; };
$("#jogarUlt").onclick = () => { const d = jogosD; if (d && d.ultimo) jogar((d.favoritos.find(j => j.alvo === d.ultimo) || { nome: d.ultimo }).nome); };
$("#jogarEdit").onclick = () => { jogarEditando = !jogarEditando; renderJogos(); };

// ---------- 💰 DarkCoins ----------
const fmtN = n => Number(n || 0).toLocaleString("pt-BR");
let coinsD = null, lojaCat = "", lojaAberto = "", rkAba = "moedas", rkPag = 0, rkPags = 1, membrosCache = [];
async function loadCoins() {
  try { coinsD = await Ponte.send("coins", {}, { timeout: 25000 }); renderCoins(); } catch (e) { $("#cSaldo").textContent = "❌"; $("#cNivel").textContent = e.message; }
  loadRank();
}
function renderCoins() {
  const d = coinsD; if (!d) return;
  $("#cSaldo").textContent = "💰 " + fmtN(d.saldo);
  $("#cNivel").innerHTML = `⭐ Nível <b>${d.lvl}</b> • ${fmtN(d.xp)}/${fmtN(d.prox)} XP${d.pos ? ` • <b>#${d.pos}</b> no servidor` : ""}${d.streak ? ` • 🔥 ${d.streak} dia${d.streak > 1 ? "s" : ""}` : ""}`;
  const at = d.ativos || {}, hora = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  $("#cAtivos").innerHTML = [at.turboXp ? `⚡ XP em dobro até ${hora(at.turboXp)}` : "", at.turboCoin ? `💸 moedas em dobro até ${hora(at.turboCoin)}` : "", at.imune ? `🛡️ imune até ${hora(at.imune)}` : ""].filter(Boolean).map(x => `<span class="chip">${x}</span>`).join("");
  $("#cDaily").disabled = !d.dailyOk; $("#cDaily").textContent = d.dailyOk ? "🎁 Pegar daily" : "✅ daily de hoje já pego — volta amanhã";
  $("#cGraf").innerHTML = grafico(d.serie || []);
  const cats = [...new Set(d.itens.map(i => i.cat))]; if (!cats.includes(lojaCat)) lojaCat = "";
  $("#cCats").innerHTML = ["", ...cats].map(c => `<button class="chip${c === lojaCat ? " sel" : ""}" data-cat="${esc(c)}">${c ? esc(c) : "tudo"}</button>`).join("");
  $("#cCats").querySelectorAll("[data-cat]").forEach(b => b.onclick = () => { lojaCat = b.dataset.cat; renderCoins(); });
  $("#cLoja").innerHTML = d.itens.filter(i => !lojaCat || i.cat === lojaCat).map(i => `<div class="it" data-it="${esc(i.id)}"><div class="top"><span style="font-size:22px">${esc(i.emoji)}</span><b>${esc(i.nome)}</b><span class="preco">${fmtN(i.preco)} 💰</span></div>${lojaAberto === i.id ? formItem(i, d) : ""}</div>`).join("") || `<div class="muted">nada aqui</div>`;
  $("#cLoja").querySelectorAll("[data-it] .top").forEach(t => t.onclick = () => { const id = t.parentNode.dataset.it; lojaAberto = lojaAberto === id ? "" : id; renderCoins(); if (lojaAberto) carregaMembros(""); });
  const f = $("#cLoja .form"); if (f) {
    f.querySelectorAll("[data-emo]").forEach(b => b.onclick = () => { f.querySelectorAll("[data-emo]").forEach(x => x.classList.remove("sel")); b.classList.add("sel"); });
    const al = f.querySelector(".fAlvo"); if (al) al.oninput = () => carregaMembros(al.value);
    f.querySelector(".fBuy").onclick = () => comprarItem(d.itens.find(i => i.id === lojaAberto), f);
  }
  const ex = d.ganhos.map(g => `<div class="row"><span style="flex:1">${esc(g.m)}</span><b style="color:var(--ok)">+${fmtN(g.v)}</b></div>`).join("") + (d.gastos.length ? `<div class="muted" style="margin-top:8px">gastos</div>` + d.gastos.map(g => `<div class="row"><span style="flex:1">${esc(g.m)}</span><b style="color:var(--bad)">${fmtN(g.v)}</b></div>`).join("") : "");
  $("#cExtrato").innerHTML = ex || "ainda sem moedas — fala no chat, fica na call e joga os jogos do Dark";
}
function formItem(i, d) {
  const p = i.precisa || "";
  return `<div class="form"><div class="desc">${esc(i.desc)}</div>` +
    (/alvo/.test(p) ? `<input class="fAlvo" list="membrosDl" placeholder="quem? (digita o nome)" autocomplete="off">` : "") +
    (/texto/.test(p) ? `<input class="fTexto" maxlength="${i.max || 100}" placeholder="${esc(i.rotulo || "texto")}${i.ex ? " — ex.: " + esc(i.ex) : ""}">` : "") +
    (p === "cor" ? `<input class="fCor" type="color" value="#8b5cf6" style="height:44px;padding:4px">` : "") +
    (p === "emoji" ? `<div>${(d.emojis || []).map(e => `<button class="chip" data-emo="${e}">${e}</button>`).join("")}</div>` : "") +
    `<button class="btn p fBuy" ${d.saldo < i.preco ? "disabled" : ""}>${d.saldo < i.preco ? `faltam ${fmtN(i.preco - d.saldo)} 💰` : `Comprar por ${fmtN(i.preco)} 💰`}</button></div>`;
}
async function carregaMembros(q) {
  try { const r = await Ponte.send("membros", { q }, { timeout: 15000 }); membrosCache = r.lista; $("#membrosDl").innerHTML = r.lista.map(m => `<option value="${esc(m.nome)}">`).join(""); } catch (_) {}
}
const idDoMembro = nome => (membrosCache.find(m => m.nome.toLowerCase() === String(nome).trim().toLowerCase()) || {}).id;
async function comprarItem(i, f) {
  const a = { item: i.id };
  if (/alvo/.test(i.precisa || "")) { a.alvo = idDoMembro(f.querySelector(".fAlvo").value); if (!a.alvo) return toast("escolhe a pessoa da lista"); }
  if (/texto/.test(i.precisa || "")) { a.texto = f.querySelector(".fTexto").value.trim(); if (!a.texto) return toast("escreve o texto"); }
  if (i.precisa === "cor") a.texto = f.querySelector(".fCor").value;
  if (i.precisa === "emoji") { const e = f.querySelector("[data-emo].sel"); if (!e) return toast("escolhe um emoji"); a.texto = e.dataset.emo; }
  if (!confirm(`Comprar ${i.nome} por ${fmtN(i.preco)} DarkCoins?`)) return;
  try { const r = await Ponte.send("comprar", a, { timeout: 40000 }); toast(String(r.msg).replace(/\*\*/g, "").split("\n")[0], 6000); lojaAberto = ""; loadCoins(); } catch (e) { toast("❌ " + e.message); }
}
// gráfico de linha simples (SVG) do saldo nos 7 dias
function grafico(serie) {
  if (!serie.length) return "sem dados ainda";
  const W = 320, H = 150, P = 26, vs = serie.map(x => x.v), max = Math.max(...vs, 1), min = Math.min(...vs, 0);
  const x = i => P + i * (W - P - 8) / Math.max(1, serie.length - 1), y = v => H - 22 - (v - min) * (H - 40) / Math.max(1, max - min);
  const pts = serie.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const dias = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  return `<svg viewBox="0 0 ${W} ${H}"><defs><linearGradient id="gg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--acc)" stop-opacity=".45"/><stop offset="1" stop-color="var(--acc)" stop-opacity="0"/></linearGradient></defs>
    <polygon points="${x(0)},${H - 22} ${pts} ${x(serie.length - 1)},${H - 22}" fill="url(#gg)"/><polyline points="${pts}" fill="none" stroke="var(--acc)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    ${serie.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="3.5" fill="var(--acc)"/><text x="${x(i)}" y="${H - 6}" font-size="10" fill="var(--dim)" text-anchor="middle">${dias[new Date(p.dia + "T12:00:00").getDay()]}</text>`).join("")}
    <text x="${x(serie.length - 1)}" y="${y(vs.at(-1)) - 8}" font-size="11" font-weight="700" fill="var(--txt)" text-anchor="end">${fmtN(vs.at(-1))}</text></svg>`;
}
$("#cDaily").onclick = async () => { try { const r = await Ponte.send("daily", {}, { timeout: 20000 }); toast(String(r.texto).replace(/\*\*/g, ""), 5000); loadCoins(); } catch (e) { toast("❌ " + e.message); } };
async function loadRank(pag = rkPag) {
  try {
    const r = await Ponte.send("ranking", { aba: rkAba, pag }, { timeout: 20000 }); rkPag = r.pag; rkPags = r.pags;
    $("#cRank").innerHTML = r.lista.map(x => `<div><span class="pos">${x.pos <= 3 ? ["🥇", "🥈", "🥉"][x.pos - 1] : x.pos}</span><span style="flex:1" class="${x.eu ? "eu" : ""}">${esc(x.nome)}${x.eu ? " (você)" : ""}</span><b>${x.txt ? esc(x.txt) : fmtN(x.v) + " 💰"}</b></div>`).join("") || `<div class="muted">ninguém ainda</div>`;
    $("#rkPag").textContent = `${r.pag + 1}/${r.pags}${r.minhaPos ? ` • você é #${r.minhaPos}` : ""}`; $("#rkPrev").disabled = r.pag <= 0; $("#rkNext").disabled = r.pag >= r.pags - 1;
  } catch (e) { $("#cRank").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
document.querySelectorAll("[data-rk]").forEach(b => b.onclick = () => { rkAba = b.dataset.rk; rkPag = 0; document.querySelectorAll("[data-rk]").forEach(x => x.classList.toggle("sel", x === b)); loadRank(0); });
$("#rkPrev").onclick = () => loadRank(rkPag - 1); $("#rkNext").onclick = () => loadRank(rkPag + 1); $("#rkEu").onclick = () => loadRank("eu");

// ---------- 🔔 notificações ----------
let notifD = null, pushLigado = false;
const horas = sel => { $(sel).innerHTML = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${String(h).padStart(2, "0")}h</option>`).join(""); };
horas("#nDailyHora"); horas("#nSil0"); horas("#nSil1");
async function loadNotif() {
  try {
    notifD = await Ponte.send("notifGet", {}, { timeout: 20000 }); renderNotif();
    if (notifD.amigos.length || notifD.call !== "nada") carregaMembros("");
  } catch (_) {}
  pushStatus();
}
function renderNotif() {
  const d = notifD; if (!d) return;
  $("#nCall").value = d.call; $("#nAmigosBox").style.display = d.call === "amigos" ? "" : "none";
  $("#nPc").checked = d.pc !== false; $("#nGols").checked = d.gols !== false; $("#nResumo").checked = d.resumo !== false; $("#nMencao").checked = d.mencao; $("#nLives").checked = d.lives; $("#nPromos").checked = d.promos; $("#nDaily").checked = d.daily;
  $("#nDailyHora").value = d.dailyHora; $("#nSil0").value = d.silencio[0]; $("#nSil1").value = d.silencio[1];
  const nome = id => (membrosCache.find(m => m.id === id) || {}).nome || "…";
  $("#nAmigos").innerHTML = d.amigos.length ? d.amigos.map(id => `<button class="chip" data-tira="${esc(id)}">✕ ${esc(nome(id))}</button>`).join("") : `<span class="muted">ninguém ainda — adiciona aqui embaixo</span>`;
  $("#nAmigos").querySelectorAll("[data-tira]").forEach(b => b.onclick = () => salvaNotif({ amigos: d.amigos.filter(x => x !== b.dataset.tira) }));
}
async function salvaNotif(p) { try { notifD = await Ponte.send("notifSet", p, { timeout: 20000 }); renderNotif(); } catch (e) { toast("❌ " + e.message); } }
$("#nCall").onchange = () => salvaNotif({ call: $("#nCall").value });
[["#nMencao", "mencao"], ["#nLives", "lives"], ["#nPromos", "promos"], ["#nDaily", "daily"], ["#nPc", "pc"], ["#nGols", "gols"], ["#nResumo", "resumo"]].forEach(([s, k]) => $(s).onchange = () => salvaNotif({ [k]: $(s).checked }));
$("#nDailyHora").onchange = () => salvaNotif({ dailyHora: +$("#nDailyHora").value });
$("#nSil0").onchange = $("#nSil1").onchange = () => salvaNotif({ silencio: [+$("#nSil0").value, +$("#nSil1").value] });
$("#nAmigoIn").oninput = () => carregaMembros($("#nAmigoIn").value);
$("#nAmigoAdd").onclick = () => { const id = idDoMembro($("#nAmigoIn").value); if (!id) return toast("escolhe a pessoa da lista"); $("#nAmigoIn").value = ""; salvaNotif({ amigos: [...(notifD ? notifD.amigos : []), id] }); };
async function pushStatus() {
  if (!N.on()) { $("#pushTxt").textContent = "só funciona no app instalado no celular"; return; }
  try { const r = await N.call("DarkNative", "pushStatus"); pushLigado = !!(r.ligado || r.salvo); $("#optPush").checked = pushLigado; if (r.ligado) $("#pushTxt").innerHTML = `<span class="listening">● ligado</span> — avisos chegam mesmo com o app fechado${r.conectado ? "" : " (conectando…)"}`; } catch (_) {}
}
$("#optPush").onchange = async () => {
  const on = $("#optPush").checked;
  if (!N.on()) { $("#optPush").checked = false; return toast("isso só funciona no app instalado no celular"); }
  try { await widgetCfg(); await N.call("DarkNative", on ? "pushIniciar" : "pushParar"); toast(on ? "🔔 pronto! se o celular perguntar, deixa o Dark rodar sem economia de bateria" : "notificações em segundo plano desligadas", 5000); }
  catch (e) { $("#optPush").checked = !on; toast("❌ " + (e.message || e)); }
  setTimeout(pushStatus, 1500);
};
// tocou na notificação → abre a tela certa
async function checaPendente() {
  if (!N.on()) return;
  try {
    const { acao } = await N.call("DarkNative", "pendente"); if (!acao) return;
    if (acao === "daily") { go("coins"); setTimeout(() => { if (!$("#cDaily").disabled) $("#cDaily").click(); }, 1500); }
    else if (acao === "coins") go("coins");
    else if (acao === "falar") { go("chat"); toast("🎙️ segura o microfone e fala", 4000); }
    else if (acao === "discord") runPhone([{ tipo: "abrir", nome: "discord" }]);
    else if (acao === "call") go("painel");
    else if (acao === "galera") go("galera");
    else if (acao === "resumo") go("painel");
    else if (acao === "staff") { go("galera"); gAbrir("staff"); }
  } catch (_) {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Ponte.T) checaPendente(); });

// ---------- 🎨 tema ----------
const CORES_T = ["#8b5cf6", "#3b82f6", "#22c55e", "#ef4444", "#ec4899", "#f97316", "#06b6d4", "#eab308"];
const FUNDOS_T = { escuro: ["#111214", "#1b1c20", "#232429", "#2e3036"], amoled: ["#000000", "#0d0d0f", "#17171a", "#232327"], azul: ["#0b1220", "#152036", "#1d2b47", "#2a3a5c"], roxo: ["#120b20", "#1d1433", "#281c46", "#382a5e"] };
function escurece(hex, f = .8) { const n = parseInt(hex.slice(1), 16); return "#" + [16, 8, 0].map(b => Math.round(((n >> b) & 255) * f).toString(16).padStart(2, "0")).join(""); }
function aplicaTema() {
  let t = {}; try { t = JSON.parse(store.get("dark_tema") || "{}"); } catch (_) {}
  const r = document.documentElement.style, cor = t.cor || "#8b5cf6", f = FUNDOS_T[t.fundo] || FUNDOS_T.escuro;
  r.setProperty("--acc", cor); r.setProperty("--acc2", escurece(cor)); r.setProperty("--bg", f[0]); r.setProperty("--card", f[1]); r.setProperty("--card2", f[2]); r.setProperty("--line", f[3]);
  $("#temaCores").innerHTML = CORES_T.map(c => `<button class="sw${c === cor ? " sel" : ""}" data-cor="${c}" style="background:${c}" aria-label="cor ${c}"></button>`).join("");
  $("#temaFundos").innerHTML = Object.keys(FUNDOS_T).map(k => `<button class="chip${k === (t.fundo || "escuro") ? " sel" : ""}" data-fundo="${k}">${{ escuro: "⚫ escuro", amoled: "🖤 preto (AMOLED)", azul: "🔵 azulado", roxo: "🟣 roxo" }[k]}</button>`).join("");
  $("#temaCores").querySelectorAll("[data-cor]").forEach(b => b.onclick = () => { t.cor = b.dataset.cor; store.set("dark_tema", JSON.stringify(t)); aplicaTema(); });
  $("#temaFundos").querySelectorAll("[data-fundo]").forEach(b => b.onclick = () => { t.fundo = b.dataset.fundo; store.set("dark_tema", JSON.stringify(t)); aplicaTema(); });
}
aplicaTema();

// ---------- 📊 monitor • ⏯️ mídia • 🎬 clipe • 📺 tela • 📁 arquivos do PC ----------
let monTimer = null;
const barra = (pct, txt) => `<div class="row" style="font-size:13px"><span style="flex:1">${txt}</span><b>${pct == null ? "—" : Math.round(pct) + "%"}</b></div><div class="bar"><i style="width:${Math.max(0, Math.min(100, pct || 0))}%;${pct > 85 ? "background:var(--bad)" : ""}"></i></div>`;
async function loadMon() {
  try {
    const m = await Ponte.send("pcMonitor", {}, { timeout: 30000 });
    const h = Math.floor(m.ligadoMin / 60), mi = m.ligadoMin % 60;
    $("#pcMon").innerHTML = barra(m.cpu, "🧠 CPU") + barra(m.ramUso, `💾 RAM (${m.ramTotalGB - m.ramLivreGB > 0 ? (m.ramTotalGB - m.ramLivreGB).toFixed(1) : "?"} de ${m.ramTotalGB} GB)`) + (m.gpu != null ? barra(m.gpu, "🎮 GPU") : "") +
      `<div class="muted" style="font-size:13px">🌡️ ${m.temp != null ? m.temp + " °C" : "temperatura: o Windows não informa neste PC"} • 💽 ${m.discoLivreGB} GB livres de ${m.discoTotalGB} • ⏱️ ligado há ${h ? h + "h" : ""}${String(mi).padStart(h ? 2 : 1, "0")}${h ? "" : " min"}</div>` +
      (m.top?.length ? `<div class="muted" style="font-size:12px;margin-top:6px">mais pesados: ${m.top.map(t => `${esc(t.n)} (${t.mb >= 1024 ? (t.mb / 1024).toFixed(1) + " GB" : t.mb + " MB"})`).join(" • ")}</div>` : "");
  } catch (e) { $("#pcMon").textContent = "❌ " + e.message; $("#pcMonAuto").checked = false; clearInterval(monTimer); }
}
$("#pcMonBtn").onclick = loadMon;
$("#pcMonAuto").onchange = () => { clearInterval(monTimer); if ($("#pcMonAuto").checked) { loadMon(); monTimer = setInterval(() => { if (tab === "casa" && document.visibilityState === "visible") loadMon(); }, 8000); } };
document.querySelectorAll("[data-midia]").forEach(b => b.onclick = () => pcMidia(b.dataset.midia));
$("#pcVol").onchange = () => pcMidia(String($("#pcVol").value));
async function pcMidia(acao) { try { const r = await Ponte.send("pcMidia", { acao }, { timeout: 20000 }); toast(r.feito, 1500); } catch (e) { toast("❌ " + e.message); } }
$("#pcClipeQual").value = store.get("dark_clipe") || "xbox"; $("#pcClipeQual").onchange = () => store.set("dark_clipe", $("#pcClipeQual").value);
$("#pcClipeBtn").onclick = async () => { try { const r = await Ponte.send("pcClipe", { qual: $("#pcClipeQual").value }, { timeout: 20000 }); toast("🎬 mandei salvar o clipe — " + r.feito, 4000); } catch (e) { toast("❌ " + e.message); } };
// tela ao vivo: pede um print, mostra, pede o próximo (para sozinho em 3 min ou se sair da aba)
let telaOn = false;
$("#telaBtn").onclick = async () => {
  if (telaOn) { telaOn = false; return; }
  telaOn = true; $("#telaBtn").textContent = "⏹ Parar"; const ate = Date.now() + 180000; let n = 0;
  $("#telaBox").innerHTML = `<span class="muted">pedindo o print…</span><img id="telaImg" alt="tela do PC">`;
  while (telaOn && Date.now() < ate && tab === "casa") {
    try { const r = await Ponte.send("pcTela", { w: 960 }, { timeout: 35000 }); if (!telaOn) break; $("#telaImg").src = "data:image/jpeg;base64," + r.jpg; n++; $("#telaBox").firstChild.textContent = `● ao vivo — ${new Date(r.t).toLocaleTimeString("pt-BR")} (toca na imagem pra tela cheia)`; }
    catch (e) { toast("❌ " + e.message); break; }
    await new Promise(r => setTimeout(r, 1500));
  }
  telaOn = false; $("#telaBtn").textContent = "▶ Ver a tela"; if (n) $("#telaBox").firstChild.textContent = "⏸ parado (toca em Ver a tela pra continuar)";
};
document.addEventListener("click", e => { if (e.target && e.target.id === "telaImg" && e.target.requestFullscreen) e.target.requestFullscreen().catch(() => {}); });
// arquivos
let arqAtual = "downloads";
async function arqListar(pasta = arqAtual) {
  $("#arqLista").innerHTML = `<div class="muted">abrindo…</div>`;
  try {
    const r = await Ponte.send("pcListar", { pasta }, { timeout: 30000 }); arqAtual = r.pasta;
    $("#arqPasta").textContent = "📂 " + r.pasta;
    const kb = k => k >= 1024 ? (k / 1024).toFixed(1) + " MB" : k + " KB";
    $("#arqLista").innerHTML = (r.pai ? `<div data-dir="${esc(r.pai)}" style="cursor:pointer">⬆️ <span style="flex:1">voltar</span></div>` : "") +
      r.itens.map(x => x.dir ? `<div data-dir="${esc(r.pasta + "\\" + x.n)}" style="cursor:pointer">📁 <span style="flex:1">${esc(x.n)}</span></div>` : `<div data-arq="${esc(r.pasta + "\\" + x.n)}" style="cursor:pointer">📄 <span style="flex:1;word-break:break-all">${esc(x.n)}</span><small class="muted">${kb(x.kb)}</small> ⬇️</div>`).join("") || `<div class="muted">pasta vazia</div>`;
    $("#arqLista").querySelectorAll("[data-dir]").forEach(d => d.onclick = () => arqListar(d.dataset.dir));
    $("#arqLista").querySelectorAll("[data-arq]").forEach(d => d.onclick = () => arqBaixar(d.dataset.arq));
  } catch (e) { $("#arqLista").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
document.querySelectorAll("[data-pasta]").forEach(b => b.onclick = () => arqListar(b.dataset.pasta));
async function arqBaixar(p) {
  try {
    let i = 0, total = 1, nome = "arquivo", partes = []; const C = window.Capacitor, nat = C && C.isNativePlatform && C.isNativePlatform(); let uri = null;
    do {
      const r = await Ponte.send("pcPedaco", { p, i }, { timeout: 60000 }); total = r.total; nome = r.nome;
      $("#arqProg").textContent = `⬇️ baixando ${nome}… ${Math.round(((i + 1) / total) * 100)}%`;
      if (nat) { if (i === 0) uri = (await C.nativePromise("Filesystem", "writeFile", { path: "dark/" + nome, data: r.b64, directory: "CACHE", recursive: true })).uri; else await C.nativePromise("Filesystem", "appendFile", { path: "dark/" + nome, data: r.b64, directory: "CACHE" }); }
      else partes.push(Uint8Array.from(atob(r.b64), c => c.charCodeAt(0)));
      i++;
    } while (i < total);
    $("#arqProg").textContent = `✅ ${nome} baixado`;
    if (nat) await C.nativePromise("Share", "share", { title: nome, files: [uri] }).catch(() => {});
    else { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(partes)); a.download = nome; a.click(); }
  } catch (e) { $("#arqProg").textContent = "❌ " + e.message; }
}
$("#arqUp").onchange = async () => {
  const f = $("#arqUp").files[0]; $("#arqUp").value = ""; if (!f) return;
  if (f.size > 50 * 1024 * 1024) return toast("máximo 50 MB");
  const P = 700000, total = Math.max(1, Math.ceil(f.size / P));
  try {
    for (let i = 0; i < total; i++) {
      const buf = new Uint8Array(await f.slice(i * P, (i + 1) * P).arrayBuffer()); let bin = ""; for (let k = 0; k < buf.length; k += 8192) bin += String.fromCharCode.apply(null, buf.subarray(k, k + 8192));
      $("#arqProg").textContent = `📤 mandando ${f.name}… ${Math.round((i / total) * 100)}%`;
      const r = await Ponte.send("pcGravar", { nome: f.name, i, total, b64: btoa(bin) }, { timeout: 60000 });
      if (r.fim) { $("#arqProg").textContent = `✅ ${f.name} tá no PC em ${r.caminho}`; toast("📤 arquivo no PC!"); }
    }
    if (arqAtual && /\\Dark$/i.test(arqAtual)) arqListar();
  } catch (e) { $("#arqProg").textContent = "❌ " + e.message; }
};

// ---------- 👥 GALERA ----------
let gAba = "perfil";
const dt = ms => new Date(ms).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
function gAbrir(a) {
  gAba = a; document.querySelectorAll("#gSub [data-g]").forEach(b => b.classList.toggle("sel", b.dataset.g === a));
  document.querySelectorAll(".gsec").forEach(x => x.classList.toggle("on", x.id === "g-" + a));
  ({ perfil: () => verPerfil(), conq: loadConq, mural: loadMural, agenda: loadAgenda, enq: loadEnq, fut: loadFut, staff: loadStaff, eps: () => loadEps() })[a]();
}
document.querySelectorAll("#gSub [data-g]").forEach(b => b.onclick = () => gAbrir(b.dataset.g));
// 👤 perfil
async function verPerfil(id = null) {
  try {
    const p = await Ponte.send("perfil", { id }, { timeout: 25000 }); const meu = !id;
    $("#perfCard").innerHTML = `<div class="row"><img class="av" src="${esc(p.avatar)}" alt=""><div style="flex:1"><div style="font-size:20px;font-weight:800">${esc(p.nome)}</div><div class="muted">${p.time ? `${p.time.emoji ? `<img src="${esc(p.time.emoji)}" style="width:18px;height:18px;vertical-align:middle">` : "⚽"} ${esc(p.time.nome)} • ` : ""}⭐ nível ${p.lvl} • #${p.pos || "-"}</div></div></div>` +
      (p.bio ? `<div style="margin:10px 0;font-style:italic">“${esc(p.bio)}”</div>` : "") +
      `<div class="muted" style="font-size:13px;margin-top:8px">💰 ${fmtN(p.coins)} • 💬 ${fmtN(p.msgs)} msgs • 🎧 ${Math.floor(p.vozMin / 60)}h de call${p.desde ? ` • no servidor desde ${new Date(p.desde).toLocaleDateString("pt-BR")}` : ""}</div>` +
      (p.jogos.length ? `<div class="chips" style="margin-top:8px">${p.jogos.map(j => `<span class="chip">🎮 ${esc(j)}</span>`).join("")}</div>` : "") +
      `<div style="font-size:24px;margin-top:8px">${p.conquistas.map(c => `<span title="${esc(c.nome)}">${c.emoji}</span>`).join(" ") || '<span class="muted" style="font-size:13px">sem conquistas ainda</span>'}</div>` +
      (meu ? "" : `<div class="row" style="margin-top:10px"><button class="btn" id="perfMeu" style="flex:1">↩️ Meu perfil</button><button class="btn bad" id="perfDen" style="flex:1">🚩 Denunciar</button></div>`);
    $("#perfEdit").style.display = meu ? "" : "none";
    if (meu) { $("#perfBio").value = p.bio; $("#perfJogos").value = p.jogos.join(", "); }
    else { $("#perfMeu").onclick = () => verPerfil(); $("#perfDen").onclick = async () => { const m = prompt(`Por que você tá denunciando ${p.nome}? (só a staff vê)`); if (!m) return; try { await Ponte.send("denunciar", { alvo: p.id, motivo: m }, { timeout: 20000 }); toast("🚩 denúncia enviada pra staff"); } catch (e) { toast("❌ " + e.message); } }; }
  } catch (e) { $("#perfCard").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
$("#perfSalvar").onclick = async () => { try { await Ponte.send("perfilSalvar", { bio: $("#perfBio").value, jogos: $("#perfJogos").value.split(",") }, { timeout: 20000 }); toast("✅ perfil salvo"); verPerfil(); } catch (e) { toast("❌ " + e.message); } };
$("#perfBusca").oninput = () => carregaMembros($("#perfBusca").value);
$("#perfVer").onclick = () => { const id = idDoMembro($("#perfBusca").value); if (!id) return toast("escolhe a pessoa da lista"); verPerfil(id); };
// 🏆 conquistas
async function loadConq() {
  try { const r = await Ponte.send("conquistas", {}, { timeout: 20000 }); const tem = r.lista.filter(c => c.t).length;
    $("#conqLista").innerHTML = `<div class="muted" style="margin-bottom:6px">${tem} de ${r.lista.length}</div>` + r.lista.map(c => `<div class="conq${c.t ? "" : " off"}"><span class="e">${c.emoji}</span><div style="flex:1"><b>${esc(c.nome)}</b><div class="muted" style="font-size:12px">${esc(c.desc)}${c.t ? ` • ✅ ${new Date(c.t).toLocaleDateString("pt-BR")}` : ""}</div></div><small class="muted">${c.quantos} 👤</small></div>`).join("");
  } catch (e) { $("#conqLista").textContent = "❌ " + e.message; }
}
// 📸 mural
async function loadMural() {
  try { const r = await Ponte.send("mural", {}, { timeout: 30000 });
    $("#muralLista").innerHTML = !r.canal ? "a staff ainda não escolheu o canal do mural (manda <b>!mural canal</b> no canal certo)" : r.fotos.map(f => `<div class="foto"><img src="${esc(f.url)}" loading="lazy" alt=""><div><b>${esc(f.autor)}</b> <small>${dt(f.t)}</small></div>${f.legenda ? `<div>${esc(f.legenda)}</div>` : ""}</div>`).join("") || "nenhuma foto ainda — posta a primeira!";
  } catch (e) { $("#muralLista").textContent = "❌ " + e.message; }
}
function comprimir(file, max = 1280, q = .8) {
  return new Promise((res, rej) => { const img = new Image(); img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL("image/jpeg", q).split(",")[1]); URL.revokeObjectURL(img.src); }; img.onerror = () => rej(new Error("não consegui abrir a imagem")); img.src = URL.createObjectURL(file); });
}
$("#muralFoto").onchange = async () => {
  const f = $("#muralFoto").files[0]; $("#muralFoto").value = ""; if (!f) return;
  try { toast("📸 enviando…"); let b = await comprimir(f); if (b.length > 1300000) b = await comprimir(f, 960, .6);
    await Ponte.send("muralPostar", { b64: b, legenda: $("#muralLeg").value, nome: "foto.jpg" }, { timeout: 60000 }); $("#muralLeg").value = ""; toast("✅ postado no mural!"); loadMural(); }
  catch (e) { toast("❌ " + e.message); }
};
// 📅 agenda
function renderAgenda(l) {
  $("#agLista").innerHTML = l.map(e => `<div style="flex-direction:column;align-items:stretch"><div class="row"><b style="flex:1">${esc(e.titulo)}</b><small class="muted">${dt(e.quando)}</small></div>${e.desc ? `<div class="muted" style="font-size:13px">${esc(e.desc)}</div>` : ""}<div class="muted" style="font-size:12px">por ${esc(e.por)} • ✅ ${e.vao.length}: ${esc(e.vao.join(", "))}</div><div class="row" style="margin-top:6px"><button class="btn${e.euVou ? " p" : ""}" data-agv="${e.id}" style="flex:1">${e.euVou ? "✅ Vou" : "Vou"}</button><button class="btn" data-agn="${e.id}" style="flex:1">Não vou</button>${e.meu ? `<button class="btn bad" data-agx="${e.id}">🗑️</button>` : ""}</div></div>`).join("") || `<div class="muted">nada marcado ainda</div>`;
  $("#agLista").querySelectorAll("[data-agv]").forEach(b => b.onclick = () => agVou(b.dataset.agv, true));
  $("#agLista").querySelectorAll("[data-agn]").forEach(b => b.onclick = () => agVou(b.dataset.agn, false));
  $("#agLista").querySelectorAll("[data-agx]").forEach(b => b.onclick = async () => { if (!confirm("Cancelar o evento?")) return; try { renderAgenda((await Ponte.send("agendaApagar", { id: b.dataset.agx }, { timeout: 20000 })).lista); } catch (e) { toast("❌ " + e.message); } });
}
async function loadAgenda() { try { renderAgenda((await Ponte.send("agenda", {}, { timeout: 20000 })).lista); } catch (e) { $("#agLista").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; } }
async function agVou(id, vou) { try { renderAgenda((await Ponte.send("agendaVou", { id, vou }, { timeout: 20000 })).lista); } catch (e) { toast("❌ " + e.message); } }
$("#agCriar").onclick = async () => {
  const q = $("#agQuando").value ? new Date($("#agQuando").value).getTime() : 0; if (!$("#agTitulo").value.trim() || !q) return toast("põe o nome e a data");
  try { renderAgenda((await Ponte.send("agendaCriar", { titulo: $("#agTitulo").value, quando: q, desc: $("#agDesc").value }, { timeout: 25000 })).lista); $("#agTitulo").value = $("#agDesc").value = ""; toast("📅 marcado! avisei a galera"); } catch (e) { toast("❌ " + e.message); }
};
// 📊 enquetes
function renderEnq(l) {
  $("#eqLista").innerHTML = l.map(q => `<div class="card"><h2>📊 ${esc(q.pergunta)}</h2><div class="muted" style="font-size:12px;margin-bottom:6px">por ${esc(q.por)} • ${q.total} voto(s) • ${q.aberta ? "acaba " + dt(q.fim) : "encerrada"}</div>${q.opcoes.map((o, i) => { const pct = q.total ? Math.round(o.n / q.total * 100) : 0; return `<button class="btn opt${q.meuVoto === i ? " p" : ""}" data-eq="${q.id}" data-i="${i}" ${q.aberta ? "" : "disabled"}><i style="width:${pct}%"></i><span>${q.meuVoto === i ? "✅ " : ""}${esc(o.o)} — ${o.n} (${pct}%)</span></button>`; }).join("")}</div>`).join("") || `<div class="card muted">nenhuma enquete ainda</div>`;
  $("#eqLista").querySelectorAll("[data-eq]").forEach(b => b.onclick = async () => { try { renderEnq((await Ponte.send("enqueteVotar", { id: b.dataset.eq, i: +b.dataset.i }, { timeout: 20000 })).lista); } catch (e) { toast("❌ " + e.message); } });
}
async function loadEnq() { try { renderEnq((await Ponte.send("enquetes", {}, { timeout: 20000 })).lista); } catch (e) { $("#eqLista").innerHTML = `<div class="card muted">❌ ${esc(e.message)}</div>`; } }
$("#eqCriar").onclick = async () => { try { renderEnq((await Ponte.send("enqueteCriar", { pergunta: $("#eqPerg").value, opcoes: $("#eqOpc").value.split("\n"), horas: +$("#eqHoras").value }, { timeout: 25000 })).lista); $("#eqPerg").value = $("#eqOpc").value = ""; toast("📊 enquete criada (também foi pro Discord)"); } catch (e) { toast("❌ " + e.message); } };
// ⚽ futebol + bolão
const logo = u => u ? `<img src="${esc(u)}" alt="">` : "⚽";
async function loadFut() {
  try {
    const r = await Ponte.send("futebol", {}, { timeout: 40000 });
    $("#futTitulo").textContent = `⚽ ${r.time.nome}`; $("#futInfo").textContent = r.time.padrao ? "sem cargo de time no Discord — mostrando o Timão" : "pelo teu cargo de time no Discord";
    const v = r.vivo;
    $("#futVivo").style.display = v ? "" : "none";
    if (v) $("#futVivo").innerHTML = `<h2>${v.estado === "in" ? "🔴 AO VIVO" : v.fim ? "🏁 Fim de jogo" : "⏰ Daqui a pouco"} • ${esc(v.ligaNome)} ${v.relogio ? "• " + esc(v.relogio) : ""}</h2><div class="placar"><div>${logo(v.casaLogo)}<div>${esc(v.casa)}</div></div><div class="gol">${v.gc ?? "-"} x ${v.gf ?? "-"}</div><div>${logo(v.foraLogo)}<div>${esc(v.fora)}</div></div></div>${(v.gols || []).length ? `<div class="muted" style="font-size:12px;margin-top:6px">⚽ ${v.gols.map(g => esc(`${g.quem} ${g.min}`)).join(" • ")}</div>` : ""}`;
    $("#futProx").innerHTML = r.proximos.map(j => `<div style="flex-direction:column;align-items:stretch"><div class="row"><b style="flex:1">${esc(j.casa)} x ${esc(j.fora)}</b><small class="muted">${dt(j.data)}</small></div><div class="muted" style="font-size:12px">${esc(j.ligaNome)}</div>${j.aberto ? `<div class="row palp" style="margin-top:6px"><span style="flex:1;font-size:13px">${j.palpite ? `teu palpite: <b>${j.palpite.gc} x ${j.palpite.gf}</b>` : "teu palpite:"}</span><input type="number" min="0" max="20" data-pc="${j.id}" value="${j.palpite ? j.palpite.gc : ""}"> x <input type="number" min="0" max="20" data-pf="${j.id}" value="${j.palpite ? j.palpite.gf : ""}"><button class="btn p" data-palp="${j.id}">🎯</button></div>` : `<div class="muted" style="font-size:12px">${j.palpite ? `teu palpite: ${j.palpite.gc} x ${j.palpite.gf}` : "palpite fechado"}</div>`}</div>`).join("") || `<div class="muted">sem jogos marcados</div>`;
    $("#futProx").querySelectorAll("[data-palp]").forEach(b => b.onclick = async () => { const id = b.dataset.palp; try { const x = await Ponte.send("palpite", { jogo: id, gc: +$(`[data-pc="${id}"]`).value, gf: +$(`[data-pf="${id}"]`).value }, { timeout: 20000 }); toast("🎯 palpite salvo: " + x.jogo); loadFut(); } catch (e) { toast("❌ " + e.message); } });
    $("#futUlt").innerHTML = r.ultimos.map(j => `<div><span style="flex:1">${esc(j.casa)} <b>${j.gc} x ${j.gf}</b> ${esc(j.fora)}</span><small class="muted">${new Date(j.data).toLocaleDateString("pt-BR")}</small></div>`).join("") || `<div class="muted">—</div>`;
    $("#futTabT").textContent = "🏆 " + r.tabela.nome;
    $("#futTab").innerHTML = r.tabela.linhas.map(l => `<div class="${l.id === r.time.espn ? "eu" : ""}" style="${l.id === r.time.espn ? "color:var(--acc);font-weight:800" : ""}"><span style="width:26px">${l.pos}</span><span style="flex:1">${esc(l.time)}</span><b>${l.pts}</b><small class="muted" style="width:46px;text-align:right">${l.j ?? ""}j</small></div>`).join("") || `<div class="muted">—</div>`;
    $("#futBolao").innerHTML = r.bolao.top.map(x => `<div><span style="width:26px">${x.pos}</span><span style="flex:1${x.eu ? ";color:var(--acc);font-weight:800" : ""}">${esc(x.nome)}</span><b>${x.pts} pts</b><small class="muted" style="margin-left:6px">🎯${x.exatos}</small></div>`).join("") || `<div class="muted">ninguém pontuou ainda — dá teu palpite!</div>`;
  } catch (e) { $("#futProx").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
// 🛡️ staff
async function loadStaff() {
  try { const s = await Ponte.send("staffStatus", {}, { timeout: 20000 }); $("#stfStatus").innerHTML = `${s.trancado ? `🔒 <b>trancado</b> desde ${dt(s.trancado.t)} (${s.trancado.canais} canais)` : "🔓 servidor aberto"} • 🚩 ${s.abertas} denúncia(s) aberta(s) • 👥 ${s.entradasMin} entrada(s) no último minuto${s.canal ? "" : "<br>⚠️ escolhe o canal dos alertas: <b>!staff canal</b>"}`; } catch (e) { $("#stfStatus").textContent = "❌ " + e.message; return; }
  loadDen(); loadStats();
}
async function loadDen() {
  try { const r = await Ponte.send("denuncias", {}, { timeout: 20000 });
    $("#stfDen").innerHTML = r.lista.map(d => `<div style="flex-direction:column;align-items:stretch;${d.status !== "aberta" ? "opacity:.5" : ""}"><div><b>${esc(d.alvoNome)}</b> <small class="muted">por ${esc(d.autorNome)} • ${dt(d.t)}${d.canal ? " • #" + esc(d.canal) : ""}</small></div><div>${esc(d.motivo)}</div>${d.status === "aberta" ? `<div class="row" style="margin-top:6px"><button class="btn" data-fic="${d.alvo}" data-n="${esc(d.alvoNome)}" style="flex:1">🔨 Moderar</button><button class="btn" data-res="${d.id}">✅</button><button class="btn" data-ign="${d.id}">🙈</button></div>` : `<small class="muted">${d.status}</small>`}</div>`).join("") || `<div class="muted">nenhuma denúncia 🎉</div>`;
    $("#stfDen").querySelectorAll("[data-fic]").forEach(b => b.onclick = () => { $("#stfAlvo").value = b.dataset.n; verFicha(b.dataset.fic); });
    $("#stfDen").querySelectorAll("[data-res],[data-ign]").forEach(b => b.onclick = async () => { await Ponte.send("denunciaResolver", { id: b.dataset.res || b.dataset.ign, status: b.dataset.res ? "resolvida" : "ignorada" }, { timeout: 20000 }).catch(e => toast("❌ " + e.message)); loadDen(); });
  } catch (e) { $("#stfDen").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
$("#stfAlvo").oninput = () => carregaMembros($("#stfAlvo").value);
$("#stfFichaBtn").onclick = () => { const id = idDoMembro($("#stfAlvo").value); if (!id) return toast("escolhe a pessoa da lista"); verFicha(id); };
async function verFicha(id) {
  try { const f = await Ponte.send("ficha", { id }, { timeout: 20000 }); renderFicha(f); } catch (e) { $("#stfFicha").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
function renderFicha(f) {
  $("#stfFicha").innerHTML = `<div class="row"><img class="av" style="width:40px;height:40px" src="${esc(f.avatar)}" alt=""><div style="flex:1"><b>${esc(f.nome)}</b><div class="muted" style="font-size:12px">${f.conta ? "conta de " + new Date(f.conta).toLocaleDateString("pt-BR") : ""}${f.entrou ? " • entrou " + new Date(f.entrou).toLocaleDateString("pt-BR") : ""}${f.castigoAte ? " • 🔇 castigo até " + dt(f.castigoAte) : ""}</div></div></div>
    <input id="modMotivo" placeholder="motivo" maxlength="300" style="margin-top:8px"><div class="row" style="margin-top:6px"><select id="modMin"><option value="5">5 min</option><option value="10">10 min</option><option value="60">1 hora</option><option value="1440">1 dia</option><option value="10080">7 dias</option></select><button class="btn" data-mod="mutar" style="white-space:nowrap">🔇 Castigo</button></div>
    <div class="grid" style="grid-template-columns:repeat(4,1fr);margin-top:6px"><button class="btn" data-mod="aviso">⚠️ Aviso</button><button class="btn" data-mod="desmutar">🔊 Tirar</button><button class="btn bad" data-mod="expulsar">👢</button><button class="btn bad" data-mod="banir">🔨</button></div>
    <div style="margin-top:8px">${f.hist.map(h => `<div class="muted" style="font-size:12px">• ${dt(h.t)} — <b>${esc(h.tipo)}</b>${h.minutos ? ` ${h.minutos} min` : ""} por ${esc(h.porNome)}: ${esc(h.motivo || "")}</div>`).join("") || '<div class="muted" style="font-size:12px">ficha limpa</div>'}</div>`;
  $("#stfFicha").querySelectorAll("[data-mod]").forEach(b => b.onclick = async () => {
    const acao = b.dataset.mod; if (["expulsar", "banir"].includes(acao) && !confirm(`${acao === "banir" ? "Banir" : "Expulsar"} ${f.nome}?`)) return;
    try { const r = await Ponte.send("moderar", { alvo: f.id, acao, minutos: +$("#modMin").value, motivo: $("#modMotivo").value }, { timeout: 25000 }); toast(r.msg); renderFicha(r.ficha); } catch (e) { toast("❌ " + e.message); }
  });
}
$("#stfTrancar").onclick = async () => { if (!confirm("Trancar o servidor? Ninguém sem cargo de staff vai conseguir mandar mensagem.")) return; try { await Ponte.send("trancar", {}, { timeout: 60000 }); toast("🔒 trancado"); loadStaff(); } catch (e) { toast("❌ " + e.message); } };
$("#stfDestrancar").onclick = async () => { try { await Ponte.send("destrancar", {}, { timeout: 60000 }); toast("🔓 destrancado"); loadStaff(); } catch (e) { toast("❌ " + e.message); } };
async function loadStats() {
  try {
    const s = await Ponte.send("stats", {}, { timeout: 25000 }); const mx = a => Math.max(1, ...a);
    const bars = a => `<div class="hbars">${a.map((n, h) => `<i title="${h}h: ${n}" style="height:${Math.round(n / mx(a) * 100)}%"></i>`).join("")}</div><div class="row muted" style="font-size:10px"><span style="flex:1">0h</span><span style="flex:1;text-align:center">12h</span><span>23h</span></div>`;
    const pico = a => { const i = a.indexOf(Math.max(...a)); return Math.max(...a) ? `${i}h` : "—"; };
    const cresc = s.membros.length > 1 ? s.membros.at(-1).n - s.membros[0].n : 0;
    $("#stfStats").innerHTML = `<div class="muted" style="font-size:13px">👥 ${s.total} membros${s.membros.length > 1 ? ` (${cresc >= 0 ? "+" : ""}${cresc} em ${s.membros.length} dias)` : ""}</div>
      <h2 style="margin-top:10px">💬 Mensagens por hora (7 dias) • pico ${pico(s.porHora)}</h2>${bars(s.porHora)}
      <h2 style="margin-top:10px">🎧 Gente na call por hora • pico ${pico(s.vozHora)}</h2>${bars(s.vozHora)}
      <h2 style="margin-top:10px">🗣️ Quem mais fala (semana)</h2>${s.falantes.map((x, i) => `<div class="row" style="font-size:13px"><span style="flex:1">${i + 1}. ${esc(x.nome)}</span><b>${fmtN(x.v)}</b></div>`).join("") || "—"}
      <h2 style="margin-top:10px">🎧 Mais tempo de call (semana)</h2>${s.call.map((x, i) => `<div class="row" style="font-size:13px"><span style="flex:1">${i + 1}. ${esc(x.nome)}</span><b>${Math.floor(x.v / 60)}h${String(x.v % 60).padStart(2, "0")}</b></div>`).join("") || "—"}`;
  } catch (e) { $("#stfStats").textContent = "❌ " + e.message; }
}

// ---------- 🎧 CALL: votar pular, soundboard, jogo, gravador, rádio, tradutor ----------
$("#votoPular").onclick = async () => { try { const r = await Ponte.send("votarPular", {}, { timeout: 25000 }); filaD = r; toast(r.pulou ? "⏭️ a galera votou, pulei!" : `🗳️ voto contado (${r.votos}/${r.precisa})`); renderMusic(r.info); } catch (e) { toast("❌ " + e.message); } };
async function loadSons() {
  try { const r = await Ponte.send("sons", {}, { timeout: 20000 });
    $("#sons").innerHTML = r.lista.filter(x => x.ok).map(x => `<button class="btn" data-som="${esc(x.id)}">${esc(x.emoji || "🔊")} ${esc(x.nome)}</button>`).join("") || `<div class="muted">nenhum som</div>`;
    $("#sons").querySelectorAll("[data-som]").forEach(b => b.onclick = async () => { try { await Ponte.send("som", { id: b.dataset.som }, { timeout: 15000 }); toast("🔊 " + b.textContent, 1500); } catch (e) { toast("❌ " + e.message); } });
  } catch (e) { $("#sons").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; }
}
$("#somArq").onchange = async () => {
  const f = $("#somArq").files[0]; $("#somArq").value = ""; if (!f) return; if (f.size > 512 * 1024) return toast("máximo 512 KB");
  const b = new Uint8Array(await f.arrayBuffer()); let bin = ""; for (let k = 0; k < b.length; k += 8192) bin += String.fromCharCode.apply(null, b.subarray(k, k + 8192));
  try { await Ponte.send("somAdd", { nome: $("#somNome").value || f.name.replace(/\.[^.]+$/, ""), emoji: $("#somEmoji").value, b64: btoa(bin) }, { timeout: 40000 }); toast("➕ som adicionado no servidor!"); loadSons(); } catch (e) { toast("❌ " + e.message); }
};
let jogoTimer = null;
function renderJogo(e) {
  $("#jogoEst").innerHTML = !e ? "nenhum jogo rolando — entra na call e começa!" : `🎵 rodada <b>${e.rodada}</b>${e.total ? "/" + e.total : ""} • ${e.aberta ? `valendo! responderam ${e.responderam.length}/${e.jogadores}` : "esperando a próxima"}<br>${e.placar.map((p, i) => `${["🥇", "🥈", "🥉"][i] || "•"} ${esc(p.nome)} ${p.pts}`).join(" • ") || "ninguém pontuou ainda"}`;
  clearTimeout(jogoTimer); if (e && tab === "musica") jogoTimer = setTimeout(loadJogoCall, 4000);
}
async function loadJogoCall() { try { renderJogo((await Ponte.send("jogoCall", { acao: "estado" }, { timeout: 15000 })).estado); } catch (_) {} }
$("#jogoIni").onclick = async () => { try { const r = await Ponte.send("jogoCall", { acao: "iniciar", segundos: 10 }, { timeout: 40000 }); toast(r.msg.replace(/\*\*/g, "")); renderJogo(r.estado); } catch (e) { toast("❌ " + e.message); } };
$("#jogoFim").onclick = async () => { try { const r = await Ponte.send("jogoCall", { acao: "encerrar" }, { timeout: 20000 }); toast(r.reply); renderJogo(r.estado); } catch (e) { toast("❌ " + e.message); } };
$("#jogoPalpBtn").onclick = async () => { const t = $("#jogoPalp").value.trim(); if (!t) return; $("#jogoPalp").value = ""; try { const r = await Ponte.send("jogoCall", { acao: "palpite", texto: t }, { timeout: 20000 }); toast(r.reply.replace(/\*\*/g, "")); renderJogo(r.estado); } catch (e) { toast("❌ " + e.message); } };
$("#jogoPalp").onkeydown = e => { if (e.key === "Enter") $("#jogoPalpBtn").click(); };
async function loadGrav() { try { const r = await Ponte.send("gravador", {}, { timeout: 15000 }); $("#optGrav").checked = r.ligado; $("#optTrad").checked = r.tradutor; $("#trechoBtn").disabled = !r.ligado; } catch (_) {} }
$("#optGrav").onchange = async () => { try { await Ponte.send("gravador", { ligar: $("#optGrav").checked }, { timeout: 20000 }); loadGrav(); } catch (e) { $("#optGrav").checked = !$("#optGrav").checked; toast("❌ " + e.message); } };
$("#optTrad").onchange = async () => { try { await Ponte.send("tradutor", { ligar: $("#optTrad").checked }, { timeout: 20000 }); toast($("#optTrad").checked ? "🌎 tradutor ligado" : "🌎 tradutor desligado"); } catch (e) { $("#optTrad").checked = !$("#optTrad").checked; toast("❌ " + e.message); } };
$("#trechoBtn").onclick = async () => { try { const r = await Ponte.send("salvarTrecho", { segundos: 30 }, { timeout: 30000 }); toast(`💾 salvei ${r.segundos} s no chat da call`); } catch (e) { toast("❌ " + e.message); } };
// 📻 rádio: pede um pedaço de ~8 s, toca, pede o próximo (uns 10 s de atraso)
let radioOn = false, radioCtx = null, radioFim = 0;
$("#radioBtn").onclick = async () => {
  if (radioOn) { radioOn = false; return; }
  radioOn = true; $("#radioBtn").textContent = "⏹ Parar de ouvir"; $("#radioTxt").textContent = "conectando…";
  try { radioCtx = radioCtx || new (window.AudioContext || window.webkitAudioContext)(); await radioCtx.resume(); } catch (_) {}
  radioFim = 0; const ate = Date.now() + 30 * 60e3;
  while (radioOn && Date.now() < ate) {
    try {
      const r = await Ponte.send("radio", {}, { timeout: 30000 });
      $("#radioTxt").textContent = `📻 ao vivo (≈10 s de atraso) • ${r.canal}: ${r.quem.join(", ") || "ninguém"}`;
      if (r.ogg && radioCtx) {
        const bytes = Uint8Array.from(atob(r.ogg), c => c.charCodeAt(0));
        const buf = await radioCtx.decodeAudioData(bytes.buffer);
        const src = radioCtx.createBufferSource(); src.buffer = buf; src.connect(radioCtx.destination);
        const quando = Math.max(radioCtx.currentTime + .1, radioFim); src.start(quando); radioFim = quando + buf.duration;
      }
    } catch (e) { toast("❌ " + e.message); break; }
    const espera = Math.max(1500, (radioFim - (radioCtx ? radioCtx.currentTime : 0) - 3) * 1000);
    await new Promise(r => setTimeout(r, Math.min(9000, espera)));
  }
  radioOn = false; $("#radioBtn").textContent = "📻 Ouvir a call"; $("#radioTxt").textContent = ""; Ponte.send("radioParar", {}, { timeout: 10000 }).catch(() => {});
};

// ---------- ☀️ resumo • ⏰ rotinas ----------
function renderResumo(r) {
  if (!r) { $("#resumoBox").textContent = "ainda sem resumo — toca no botão (ou espera o de 8h)"; return; }
  $("#resumoBox").innerHTML = `<div style="font-size:12px">últimas ${r.horas}h • ${dt(r.t)}</div><div style="color:var(--txt);margin-top:4px">💬 ${r.msgs} mensagens${r.pessoas.length ? ` • quem mais falou: ${r.pessoas.map(p => esc(p.k) + " (" + p.v + ")").join(", ")}` : ""}${r.call.length ? `<br>🎧 na call: ${r.call.map(x => esc(x.nome) + " " + x.min + " min").join(", ")}` : ""}${r.entraram.length ? `<br>👋 entrou: ${esc(r.entraram.join(", "))}` : ""}${r.eventos.length ? `<br>📅 hoje: ${r.eventos.map(e => esc(e.titulo)).join(", ")}` : ""}${r.niver.length ? `<br>🎂 aniversário: ${esc(r.niver.join(", "))}` : ""}</div>${r.ia ? `<div style="white-space:pre-line;margin-top:6px;color:var(--txt)">${esc(r.ia)}</div>` : ""}`;
}
async function loadResumo(novo = false) { try { renderResumo((await Ponte.send("resumo", { novo }, { timeout: novo ? 60000 : 20000 })).resumo); } catch (e) { $("#resumoBox").textContent = "❌ " + e.message; } }
$("#resumoBtn").onclick = () => { $("#resumoBox").textContent = "resumindo…"; loadResumo(true); };
const DIAS_T = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"]; let rotDias = new Set([1, 2, 3, 4, 5]);
function renderDias() { $("#rotDias").innerHTML = DIAS_T.map((d, i) => `<button class="chip${rotDias.has(i) ? " sel" : ""}" data-dia="${i}">${d}</button>`).join(""); $("#rotDias").querySelectorAll("[data-dia]").forEach(b => b.onclick = () => { const i = +b.dataset.dia; rotDias.has(i) ? rotDias.delete(i) : rotDias.add(i); renderDias(); }); }
renderDias();
function renderRot(l) {
  const nomeA = { jogar: "🎮", ligarpc: "🖥️ ligar PC", avisar: "📢", lembrar: "⏰", musica: "🎵" };
  $("#rotLista").innerHTML = l.map(r => `<div style="flex-direction:column;align-items:stretch"><div class="row"><b style="flex:1">${r.ativa ? "🟢" : "⚪"} ${esc(r.nome)}</b><small class="muted">${r.dias.map(d => DIAS_T[d]).join(" ")} • ${r.hora}</small></div><div class="muted" style="font-size:12px">${r.acoes.map(a => nomeA[a.tipo] + (a.texto ? " " + esc(a.texto) : "")).join(" + ")}</div><div class="row" style="margin-top:6px"><button class="btn" data-rtest="${r.id}" style="flex:1">▶️ Testar agora</button><button class="btn bad" data-rdel="${r.id}">🗑️</button></div></div>`).join("") || `<div class="muted">nenhuma rotina — ex.: todo dia às 19h liga o PC e abre o Minecraft</div>`;
  $("#rotLista").querySelectorAll("[data-rtest]").forEach(b => b.onclick = async () => { try { const r = await Ponte.send("rotinaTestar", { id: b.dataset.rtest }, { timeout: 60000 }); const extra = []; toast(r.res.join(" • ").replace(/\*\*/g, ""), 6000); } catch (e) { toast("❌ " + e.message); } });
  $("#rotLista").querySelectorAll("[data-rdel]").forEach(b => b.onclick = async () => { if (!confirm("Apagar a rotina?")) return; try { renderRot((await Ponte.send("rotinaApagar", { id: b.dataset.rdel }, { timeout: 20000 })).lista); } catch (e) { toast("❌ " + e.message); } });
}
async function loadRot() { try { renderRot((await Ponte.send("rotinas", {}, { timeout: 20000 })).lista); } catch (e) { $("#rotLista").innerHTML = `<div class="muted">❌ ${esc(e.message)}</div>`; } }
$("#rotSalvar").onclick = async () => {
  const acoes = [["#raJogar", "jogar", "#raJogarT"], ["#raPc", "ligarpc", null], ["#raAvisar", "avisar", "#raAvisarT"], ["#raLembrar", "lembrar", "#raLembrarT"], ["#raMusica", "musica", "#raMusicaT"]].filter(([c]) => $(c).checked).map(([, tipo, t]) => ({ tipo, texto: t ? $(t).value : "" }));
  try { renderRot((await Ponte.send("rotinaSalvar", { nome: $("#rotNome").value || "Rotina", hora: $("#rotHora").value, dias: [...rotDias], acoes }, { timeout: 20000 })).lista); toast("⏰ rotina salva"); $("#rotNome").value = ""; } catch (e) { toast("❌ " + e.message); }
};

// ---------- 🚗 modo carro ----------
function carroMostra(t) { if ($("#carro").classList.contains("on")) $("#carroTxt").textContent = String(t).replace(/\*\*/g, "").slice(0, 300); }
$("#carroBtn").onclick = () => { $("#carro").classList.add("on"); try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {}); } catch (_) {} };
$("#carroSair").onclick = () => { $("#carro").classList.remove("on"); try { document.exitFullscreen && document.fullscreenElement && document.exitFullscreen().catch(() => {}); } catch (_) {} };
$("#carroMic").addEventListener("pointerdown", e => { $("#carroMic").classList.add("rec"); $("#carroTxt").textContent = "🎙️ ouvindo… solta quando terminar"; startRec(e); });
["pointerup", "pointerleave", "pointercancel"].forEach(ev => $("#carroMic").addEventListener(ev, e => { $("#carroMic").classList.remove("rec"); stopRec(e); }));
$("#carroPlay").onclick = () => Ponte.send("musicaCtl", { acao: filaD && filaD.info && filaD.info.playing ? "pause" : "resume" }, { timeout: 20000 }).then(r => { if (filaD) filaD.info = r.info; carroMostra(r.reply || "⏯"); falar(r.reply || ""); }).catch(e => carroMostra("❌ " + e.message));
$("#carroProx").onclick = () => Ponte.send("musicaCtl", { acao: "skip" }, { timeout: 20000 }).then(r => { carroMostra(r.reply || "⏭"); falar(r.reply || ""); }).catch(e => carroMostra("❌ " + e.message));
$("#carroChegando").onclick = async () => { try { await Ponte.send("avisarGrupo", { texto: "tô chegando! 🚗" }, { timeout: 20000 }); carroMostra("📢 avisei no grupo que você tá chegando"); falar("avisei no grupo que você tá chegando"); } catch (e) { carroMostra("❌ " + e.message); } };
$("#carroJogar").onclick = async () => { try { const r = await Ponte.send("jogar", { jogo: "" }, { timeout: 45000 }); await runPhone(r.phone); carroMostra(r.reply); falar(r.reply.replace(/\*\*/g, "")); } catch (e) { carroMostra("❌ " + e.message); } };

// ---------- 📲 widget da tela inicial ----------
async function widgetCfg() {
  if (!N.on()) return;
  try { await N.call("DarkNative", "widgetCfg", { relay: Ponte.relay, key: Ponte.keyB64, cmd: Ponte.T.cmd, res: Ponte.T.res }); } catch (_) {}
}

// ---------- música ----------
function renderMusic(m) {
  if (!m) { $("#npTitle").textContent = "bot de música desligado"; $("#npArt").innerHTML = NOTE; return; }
  const c = m.current;
  $("#npTitle").textContent = c ? c.title : "nada tocando";
  $("#npArtist").textContent = c ? `${c.author}${m.paused ? " • pausado" : ""}` : (m.online ? "" : "servidor de música offline");
  $("#npArt").innerHTML = c?.art ? `<img src="${esc(c.art)}" alt="">` : NOTE;
  $("#npBar").style.width = c?.ms ? Math.min(100, (m.position / c.ms) * 100) + "%" : "0";
  $("#npVol").textContent = `volume ${m.volume ?? "–"}${m.repeat && m.repeat !== "off" ? " • repetindo " + (m.repeat === "queue" ? "a fila" : "a música") : ""}`;
  $("#ppIcon").innerHTML = m.playing ? `<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>` : `<path d="M8 5v14l11-7z"/>`;
  $("#playPause").dataset.state = m.playing ? "playing" : m.paused ? "paused" : "idle";
  const cu = (filaD && filaD.curtidas) || {};
  $("#queue").innerHTML = (m.list || []).map(x => `<div data-n="${x.n}"><span class="n">${x.n}</span><span style="flex:1;min-width:0" class="${x.now ? "now" : ""}">${esc(x.title)}<br><span class="muted">${esc(x.author)} • ${fmtT(x.ms)}</span></span>${x.now ? "▶" : ""}<button class="chip${cu[x.title] && cu[x.title].eu ? " sel" : ""}" data-like="${esc(x.title)}">👍 ${cu[x.title] ? cu[x.title].n : 0}</button></div>`).join("") || `<div class="muted">vazia</div>`;
  $("#queue").querySelectorAll("[data-n]").forEach(d => d.onclick = e => { if (e.target.closest("[data-like]")) return; music(`pular para música ${d.dataset.n}`); });
  $("#queue").querySelectorAll("[data-like]").forEach(b => b.onclick = async () => { try { filaD = await Ponte.send("curtir", { titulo: b.dataset.like }, { timeout: 20000 }); renderMusic(filaD.info); } catch (e) { toast("❌ " + e.message); } });
  if (filaD && filaD.pular) $("#votoPular").textContent = `⏭️ Votar pra pular (${filaD.pular.votos}/${filaD.pular.precisa})${filaD.pular.eu ? " ✅" : ""}`;
}
async function loadMusic() {
  try {
    const r = await Ponte.send("musicaInfo", {}, { timeout: 25000 });
    try { filaD = await Ponte.send("fila", {}, { timeout: 20000 }); } catch (_) {}
    renderMusic(r.info); loadSons(); loadJogoCall(); loadGrav();
    $("#plChips").innerHTML = (r.playlists || []).map(p => `<button class="chip" data-pl="${esc(p.meu ? "toca minha playlist" : "toca a playlist do " + p.dono)}">🎶 ${esc(p.meu ? "minha playlist" : p.dono)}</button>`).join("");
    $("#plChips").querySelectorAll("[data-pl]").forEach(b => b.onclick = () => music(b.dataset.pl));
  } catch (e) { toast("❌ " + e.message); }
}
async function music(cmd) {
  try { const r = await Ponte.send("musica", { cmd }, { timeout: 45000 }); if (r.reply) toast(r.reply, 3500); renderMusic(r.info); } catch (e) { toast("❌ " + e.message); }
}
document.querySelectorAll("[data-m]").forEach(b => b.onclick = () => music(b.dataset.m));
$("#playPause").onclick = () => music($("#playPause").dataset.state === "playing" ? "pausa" : "continua");
$("#playBtn").onclick = () => { const v = $("#playIn").value.trim(); if (!v) return; $("#playIn").value = ""; music("toca " + v); };
$("#playIn").onkeydown = e => { if (e.key === "Enter") $("#playBtn").click(); };

// ---------- servidor ----------
let chansLoaded = false;
async function loadChannels() {
  if (chansLoaded) return;
  try {
    const r = await Ponte.send("canais", {}, { timeout: 25000 });
    const last = store.get("dark_chan");
    $("#chanSel").innerHTML = r.canais.map(c => `<option value="${esc(c.id)}" ${c.id === last ? "selected" : ""}>#${esc(c.name)}${c.cat ? "  ·  " + esc(c.cat) : ""}</option>`).join("");
    chansLoaded = true;
  } catch (e) { toast("❌ " + e.message); }
}
$("#chanSel").onchange = () => store.set("dark_chan", $("#chanSel").value);
const canal = () => $("#chanSel").value;
$("#sayBtn").onclick = () => busy($("#sayBtn"), async () => { const t = $("#sayIn").value.trim(); if (!t) return toast("escreve a mensagem"); await Ponte.send("say", { canal: canal(), text: t }); $("#sayIn").value = ""; toast("✅ mandei"); }).catch(() => {});
const acao = (btn, a) => busy(btn, async () => { const r = await Ponte.send("acao", { canal: canal(), acao: a }); toast((r.results || []).join(" • ") || "✅ feito", 3500); return r; });
document.querySelectorAll("[data-a]").forEach(b => b.onclick = () => {
  const t = b.dataset.a;
  if (t === "modo_lento") { const s = prompt("Modo lento de quantos segundos? (0 desliga)", "10"); if (s === null) return; return acao(b, { tipo: t, canal: "aqui", segundos: Number(s) || 0 }).catch(() => {}); }
  acao(b, { tipo: t, canal: "aqui" }).catch(() => {});
});
$("#clearBtn").onclick = () => { const n = Number($("#clearN").value) || 20; if (!confirm(`Apagar as últimas ${n} mensagens do canal?`)) return; acao($("#clearBtn"), { tipo: "limpar", canal: "aqui", quantidade: n }).catch(() => {}); };
$("#pollBtn").onclick = () => {
  const q = $("#pollQ").value.trim(), o = $("#pollO").value.split("\n").map(x => x.trim()).filter(Boolean);
  if (!q || o.length < 2) return toast("pergunta + pelo menos 2 opções");
  acao($("#pollBtn"), { tipo: "enquete", pergunta: q, opcoes: o, horas: Number($("#pollH").value) }).then(() => { $("#pollQ").value = ""; $("#pollO").value = ""; }).catch(() => {});
};
$("#printBtn").onclick = () => busy($("#printBtn"), async () => {
  const tipo = $("#printSel").value;
  const r = await Ponte.send("print", { tipo, canal: canal(), n: 20 }, { timeout: 60000 });
  const b64 = r.png.replace(/-/g, "+").replace(/_/g, "/");
  $("#printOut").innerHTML = `<img class="printimg" src="data:image/png;base64,${b64}" alt="print"><div style="height:8px"></div><button class="btn wide" id="shareBtn">Salvar / compartilhar</button>`;
  $("#shareBtn").onclick = () => sharePng(b64, `print-${tipo}.png`);
}).catch(() => {});
async function sharePng(b64, name) {
  const C = window.Capacitor;
  if (C?.isNativePlatform?.()) {
    try {
      // chamada direta aos plugins nativos (Filesystem + Share do Capacitor)
      const w = await C.nativePromise("Filesystem", "writeFile", { path: name, data: b64, directory: "CACHE" });
      await C.nativePromise("Share", "share", { title: "Print do Dark", files: [w.uri] });
    } catch (e) { if (!/cancel/i.test(e.message || "")) toast("❌ " + e.message); }
    return;
  }
  const a = document.createElement("a"); a.href = "data:image/png;base64," + b64; a.download = name; a.click();
}

// ---------- início ----------
async function start(code) {
  await Ponte.setup(code);
  $("#pair").classList.add("hidden"); ["#hdr", "#main", "#nav"].forEach(s => $(s).classList.remove("hidden"));
  go(typeof abaInicial === "function" ? abaInicial() : "painel");
  widgetCfg(); checaPendente();
}
$("#pairBtn").onclick = () => {
  const btn = $("#pairBtn"); btn.disabled = true;
  const code = $("#pairCode").value.trim();
  $("#pairMsg").textContent = "testando…";
  (async () => {
    try { await Ponte.setup(code); await Ponte.send("ping", {}, { timeout: 20000 }); }
    catch (e) { $("#pairMsg").textContent = "❌ " + (e.message === "código inválido" ? "código inválido — confere se copiou inteiro" : e.message); return; }
    store.set("dark_code", code); $("#pairMsg").textContent = ""; await start(code); toast("✅ conectado no Dark");
  })().finally(() => { btn.disabled = false; });
};
setInterval(() => { if (document.hidden || !Ponte.key) return; if (tab === "painel") loadStatus(); else if (tab === "musica") loadMusic(); }, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && Ponte.key) { if (Date.now() - Ponte.lastRx > 60000) Ponte.listen(); go(tab); } });
// ================= TV BOX: ponte de casa por número curto =================
const TV = {
  timer: null, until: 0,
  relay: () => String(window.DARK_RELAY || "https://ntfy.sh").replace(/\/+$/, ""),
  async topics(code) { const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("dark-base-pair-v1:" + code)))).map(x => x.toString(16).padStart(2, "0")).join(""); return { k: `dbp_${h.slice(0, 24)}_k`, c: `dbp_${h.slice(24, 48)}_c` }; },
  show() { $("#pair").classList.add("hidden"); $("#tvBase").classList.remove("hidden"); },
  stop() { clearInterval(this.timer); this.timer = null; },
  async pair() {
    this.stop(); this.show(); $("#tvOn").classList.add("hidden"); $("#tvPair").classList.remove("hidden");
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, "0");
    $("#tvCode").textContent = "…"; $("#tvPairMsg").textContent = "o número muda a cada 10 minutos";
    try {
      const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
      const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
      const T = await this.topics(code), relay = this.relay(), t0 = Math.floor(Date.now() / 1000) - 5;
      await fetch(`${relay}/${T.k}`, { method: "POST", body: JSON.stringify({ pub: b64u(pub) }) });
      $("#tvCode").textContent = `!pc base ${code.slice(0, 4)} ${code.slice(4)}`;
      this.until = Date.now() + 10 * 60e3;
      this.timer = setInterval(async () => {
        if (Date.now() > this.until) return this.pair();
        try {
          const lines = (await (await fetch(`${relay}/${T.c}/json?poll=1&since=${t0}`)).text()).split("\n").filter(Boolean);
          for (const l of lines) {
            const ev = JSON.parse(l); if (ev.event && ev.event !== "message") continue;
            let j; try { j = JSON.parse(ev.message); } catch (_) { continue; } if (!j.pub || !j.box) continue;
            const other = await crypto.subtle.importKey("raw", unb64u(j.pub), { name: "ECDH", namedCurve: "P-256" }, false, []);
            const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: other }, kp.privateKey, 256));
            const k = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", concat(bits, enc.encode("dark-base-pair-v1:" + code))), "AES-GCM", false, ["decrypt"]);
            const box = unb64u(j.box); let cfg;
            try { cfg = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.subarray(0, 12), additionalData: enc.encode(T.c) }, k, box.subarray(12)))); } catch (_) { continue; }
            this.stop();
            if (!N.on()) { $("#tvPairMsg").textContent = "❌ isso só funciona no app instalado"; return; }
            await N.call("DarkNative", "baseIniciar", { relay: cfg.relay, key: cfg.key, cmd: cfg.cmd, res: cfg.res });
            store.set("dark_tv", "1"); toast("📡 pronto! esta TV Box agora é a ponte de casa", 5000);
            return this.status();
          }
        } catch (_) {}
      }, 3000);
    } catch (e) { $("#tvPairMsg").textContent = "❌ " + (e.message || e); }
  },
  async status() {
    this.stop(); this.show(); $("#tvPair").classList.add("hidden"); $("#tvOn").classList.remove("hidden");
    const tick = async () => {
      try { const r = await N.call("DarkNative", "baseStatus"); $("#tvStatus").innerHTML = r.ligado ? `<span class="listening">● ponte ligada</span>${r.conectado ? "" : " (reconectando…)"}${r.ultimoSinal ? "<br>último sinal pro PC: " + new Date(r.ultimoSinal).toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : ""}` : "⚫ ponte desligada"; } catch (_) { $("#tvStatus").textContent = "⚫ ponte desligada"; }
    };
    tick(); this.timer = setInterval(tick, 10000);
  },
};
$("#tvBtn").onclick = () => { if (!N.on()) return toast("isso só funciona no app instalado na TV Box ou celular"); TV.pair(); };
$("#tvSair").onclick = async () => {
  TV.stop();
  if (store.get("dark_tv") === "1") { if (!confirm("Desligar a ponte de casa nesta TV Box?")) return TV.status(); try { await N.call("DarkNative", "baseParar"); } catch (_) {} store.del("dark_tv"); }
  $("#tvBase").classList.add("hidden"); $("#pair").classList.remove("hidden");
};
// ================= 📺 TV do Dark: addons (listas M3U, addons .json do Dark, atalhos) =================
const ADDONS_PADRAO = [
  { id: "futebol", nome: "⚽ Futebol grátis", desc: "jogos ao vivo de graça e legais", tipo: "atalhos", padrao: true, atalhos: [
    { nome: "CazéTV", icone: "⚽", url: "https://www.youtube.com/@CazeTV/streams", desc: "jogos ao vivo no YouTube" },
    { nome: "ge tv", icone: "🟢", url: "https://www.youtube.com/results?search_query=ge+tv+ao+vivo", desc: "Brasileirão e mais no YouTube" },
    { nome: "Globoplay", icone: "▶️", app: "com.globo.globotv", url: "https://globoplay.globo.com", desc: "TV Globo ao vivo" },
    { nome: "+SBT", icone: "📡", url: "https://play.google.com/store/search?q=%2BSBT&c=apps", desc: "SBT ao vivo" },
  ] },
  { id: "filmes", nome: "🎬 Filmes grátis", desc: "filmes e séries com anúncio, liberados", tipo: "atalhos", padrao: true, atalhos: [
    { nome: "Pluto TV", icone: "🪐", app: "tv.pluto.android", url: "https://pluto.tv", desc: "canais de filme 24h" },
    { nome: "Plex", icone: "🎞️", app: "com.plexapp.android", url: "https://watch.plex.tv", desc: "filmes sob demanda" },
    { nome: "NetMovies", icone: "🍿", url: "https://www.netmovies.com.br", desc: "filmes dublados" },
    { nome: "Mercado Play", icone: "🛒", url: "https://play.google.com/store/search?q=Mercado%20Play&c=apps", desc: "filmes e séries" },
    { nome: "Libreflix", icone: "🇧🇷", url: "https://libreflix.org", desc: "cinema nacional" },
    { nome: "Vix", icone: "📼", url: "https://vix.com", desc: "filmes e novelas" },
  ] },
  { id: "br", nome: "🇧🇷 Canais do Brasil", desc: "canais abertos e grátis (iptv-org)", tipo: "canais", padrao: true, url: "https://iptv-org.github.io/iptv/countries/br.m3u" },
  { id: "pt", nome: "🌎 Português (mundo)", desc: "mais canais, mais instáveis", tipo: "canais", padrao: true, url: "https://iptv-org.github.io/iptv/languages/por.m3u" },
];
const TVI = {
  canais: [], lista: "br", grupo: "", vista: "inicio", cache: {},
  _get(k, d) { try { return JSON.parse(store.get(k) || "null") ?? d; } catch (_) { return d; } },
  instalados() {
    let l = this._get("tv_addons", null);
    if (!l) { // primeira vez: addons grátis + listas antigas viram addon
      l = ADDONS_PADRAO.map(a => ({ id: a.id, on: true }));
      for (const m of this._get("tv_listas", [])) l.push({ id: m.id, on: true, nome: m.nome.replace(/^📁\s*/, "📁 "), tipo: "canais", url: m.url, desc: "lista própria" });
      store.set("tv_addons", JSON.stringify(l));
    }
    return l.map(x => ({ ...(ADDONS_PADRAO.find(a => a.id === x.id) || {}), ...x }));
  },
  salvar(l) { store.set("tv_addons", JSON.stringify(l.map(a => a.padrao ? { id: a.id, on: a.on } : a))); },
  ativos(tipo) { return this.instalados().filter(a => a.on && (!tipo || a.tipo === tipo)); },
  favs() { return this._get("tv_favs", []); },
  todas() { return [{ id: "fav", nome: "⭐ Favoritos" }, ...this.ativos("canais")]; },
  // lê M3U: #EXTINF:-1 tvg-logo="…" group-title="…",Nome (720p) [Not 24/7] \n url
  parse(txt) {
    const out = []; let cur = null;
    for (let l of String(txt).split(/\r?\n/)) {
      l = l.trim(); if (!l) continue;
      if (l.startsWith("#EXTINF")) {
        const at = k => { const m = new RegExp(k + '="([^"]*)"', "i").exec(l); return m ? m[1] : ""; };
        const i = l.lastIndexOf(",");
        let nome = (i >= 0 ? l.slice(i + 1) : "").trim() || at("tvg-name") || "Canal";
        const instavel = /\[(?:not 24\/7|geo-blocked)\]/i.test(nome);
        const q = (/\((\d{3,4}p)\)/.exec(nome) || [])[1] || "";
        nome = nome.replace(/\s*\[[^\]]*\]/g, "").replace(/\s*\(\d{3,4}p\)/, "").trim();
        cur = { nome, logo: at("tvg-logo"), grupo: (at("group-title").split(";")[0] || "Outros").trim() || "Outros", q, instavel };
      } else if (!l.startsWith("#") && cur) { if (/^(https?|rtmp|rtsp):\/\//i.test(l)) out.push({ ...cur, url: l }); cur = null; }
    }
    const by = new Map();
    for (const c of out) { const k = c.nome.toLowerCase(); const e = by.get(k); if (e) { if (!e.urls.includes(c.url)) e.urls.push(c.url); if (!e.logo) e.logo = c.logo; if (e.instavel && !c.instavel) e.instavel = false; } else by.set(k, { ...c, urls: [c.url] }); }
    return [...by.values()];
  },
  async baixar(url) {
    if (N.on()) { const r = await N.call("DarkNative", "baixarTexto", { url }); return r.texto; }
    const r = await fetch(url); if (!r.ok) throw new Error("respondeu " + r.status); return r.text();
  },
  // canais de um addon (com cache de 6h)
  async canaisDe(a, force = false) {
    if (a.canais) return this.parse(a.canais.map(c => `#EXTINF:-1 tvg-logo="${c.logo || ""}" group-title="${c.grupo || a.nome}",${c.nome}\n${c.url}`).join("\n"));
    if (a.m3uTexto) return (this.cache[a.id] = this.parse(a.m3uTexto));
    if (this.cache[a.id] && !force) return this.cache[a.id];
    const ck = "tv_cache_" + a.id; let txt = null;
    const c = this._get(ck, null); if (!force && c && Date.now() - c.t < 6 * 3600e3 && c.txt) txt = c.txt;
    if (!txt) { txt = await this.baixar(a.url); store.set(ck, JSON.stringify({ t: Date.now(), txt: txt.length < 3e6 ? txt : "" })); }
    return (this.cache[a.id] = this.parse(txt));
  },
  // ---------- vistas ----------
  ver(v) {
    this.vista = v;
    document.querySelectorAll("#tvAbas button").forEach(b => b.classList.toggle("sel", b.dataset.v === v));
    $("#tvInicio").classList.toggle("hidden", v !== "inicio"); $("#tvCanais").classList.toggle("hidden", v !== "canais"); $("#tvAddons").classList.toggle("hidden", v !== "addons");
    if (v === "inicio") this.inicio(); if (v === "canais") (this.canais.length ? this.render() : this.carregar(this.lista)); if (v === "addons") this.renderAddons();
  },
  abrir() { this.ver(this.vista); },
  tile(o, i, tipo) { return `<button data-${tipo}="${i}">${o.logo ? `<img src="${esc(o.logo)}" loading="lazy" onerror="this.outerHTML='<div class=sem>${esc(o.nome.slice(0, 2).toUpperCase())}</div>'">` : `<div class="sem">${esc(o.icone || o.nome.slice(0, 2).toUpperCase())}</div>`}<span>${esc(o.nome)}</span>${o.desc ? `<small style="opacity:.55;font-size:11px">${esc(o.desc)}</small>` : ""}</button>`; },
  async inicio() {
    const el = $("#tvInicio"); const ult = store.get("tv_ultimo");
    const rows = []; const acoes = [];
    const at = this.ativos("atalhos");
    for (const a of at) { const ini = acoes.length; acoes.push(...a.atalhos.map(x => ({ t: "atalho", x }))); rows.push(`<div class="tvrow"><h3>${esc(a.nome)}</h3><div class="tvscroll">${a.atalhos.map((x, k) => this.tile(x, ini + k, "a")).join("")}</div></div>`); }
    const fav = this.favs(); if (fav.length) { const ini = acoes.length; acoes.push(...fav.map((c, k) => ({ t: "canal", lista: fav, i: k }))); rows.splice(at.length ? 1 : 0, 0, `<div class="tvrow"><h3>⭐ Favoritos</h3><div class="tvscroll">${fav.map((c, k) => this.tile(c, ini + k, "a")).join("")}</div></div>`); }
    el.innerHTML = `<button class="tvhero" data-a="-1"><b>${ult ? "▶ Continuar: " + esc(ult) : "📺 TV do Dark"}</b><span>${ult ? "último canal que você viu" : "futebol, filmes e canais grátis — instala mais addons na aba 🧩"}</span></button>` + rows.join("") + `<div class="muted" id="tvIniMsg" style="margin:0 16px">carregando canais…</div>`;
    const liga = () => el.querySelectorAll("[data-a]").forEach(b => b.onclick = () => { const n = Number(b.dataset.a); if (n < 0) return ult ? this.porNome(ult) : this.ver("canais"); const o = acoes[n]; if (!o) return; o.t === "atalho" ? this.atalho(o.x) : this.tocar(o.lista, o.i); });
    liga();
    // fileiras por categoria dos addons de canais
    const cats = [["🎬 Filmes 24h", /filme|movie|cine/i], ["📰 Notícias", /news|not[ií]c/i], ["🧒 Infantil", /kids|infantil|anima/i], ["⚽ Esportes", /sport|esporte/i], ["🎵 Música", /music|m[uú]sica/i], ["📺 TV aberta", /general|geral|entretenimento|entertainment/i]];
    let todos = [];
    for (const a of this.ativos("canais")) { try { todos = todos.concat((await this.canaisDe(a)).map(c => ({ ...c, _a: a.id }))); } catch (_) {} }
    if (this.vista !== "inicio") return;
    const extra = [];
    for (const [t, rx] of cats) {
      const l = todos.filter(c => rx.test(c.grupo) || (t.includes("Filmes") && rx.test(c.nome))).sort((x, y) => (x.instavel - y.instavel) || (!!y.logo - !!x.logo)).slice(0, 30);
      if (!l.length) continue; const ini = acoes.length; acoes.push(...l.map((c, k) => ({ t: "canal", lista: l, i: k })));
      extra.push(`<div class="tvrow"><h3>${t}</h3><div class="tvscroll">${l.map((c, k) => this.tile(c, ini + k, "a")).join("")}</div></div>`);
    }
    const m = $("#tvIniMsg"); if (m) m.outerHTML = extra.join("") || `<div class="muted" style="margin:0 16px">${todos.length ? "" : "sem addon de canais ligado"}</div>`;
    liga();
  },
  async atalho(x) {
    toast("abrindo " + x.nome + "…");
    if (N.on()) { try { await N.call("DarkNative", "abrirAtalho", { app: x.app || "", url: x.url || "" }); } catch (e) { toast("❌ " + (e.message || e)); } }
    else window.open(x.url, "_blank");
    return `📺 abrindo ${x.nome}`;
  },
  // ---------- canais ----------
  async carregar(id, force = false) {
    this.lista = id; this.grupo = "";
    if (id === "fav") { this.canais = this.favs(); return this.render(); }
    const a = this.todas().find(x => x.id === id); if (!a) { const p = this.ativos("canais")[0]; if (p && p.id !== id) return this.carregar(p.id); this.canais = []; return this.render(); }
    $("#tvMsg").textContent = "carregando " + a.nome + "…"; $("#tvGrade").innerHTML = "";
    try { this.canais = await this.canaisDe(a, force); } catch (e) { $("#tvMsg").textContent = "❌ não consegui baixar: " + (e.message || e); this.canais = []; return this.render(true); }
    this.render();
  },
  visiveis() {
    const q = $("#tvBusca").value.trim().toLowerCase(); const n = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    return this.canais.filter(c => (!this.grupo || c.grupo === this.grupo) && (!q || n(c.nome + " " + c.grupo).includes(n(q))));
  },
  render(semMsg) {
    $("#tvListas").innerHTML = this.todas().map(l => `<button class="chip${l.id === this.lista ? " sel" : ""}" data-l="${esc(l.id)}">${esc(l.nome)}</button>`).join("");
    $("#tvListas").querySelectorAll("[data-l]").forEach(b => b.onclick = () => this.carregar(b.dataset.l));
    const grupos = [...new Set(this.canais.map(c => c.grupo))].sort();
    $("#tvGrupos").innerHTML = grupos.length > 1 ? [`<button class="chip${!this.grupo ? " sel" : ""}" data-g="">Todos</button>`, ...grupos.map(g => `<button class="chip${g === this.grupo ? " sel" : ""}" data-g="${esc(g)}">${esc(g)}</button>`)].join("") : "";
    $("#tvGrupos").querySelectorAll("[data-g]").forEach(b => b.onclick = () => { this.grupo = b.dataset.g; this.render(); });
    const v = this.visiveis(), favs = new Set(this.favs().map(f => f.nome.toLowerCase()));
    if (!semMsg) $("#tvMsg").textContent = this.lista === "fav" && !v.length ? "sem favoritos ainda: segura o dedo (ou OK longo) num canal pra favoritar" : `${v.length} canais${v.some(c => c.instavel) ? " • os com ⚠ às vezes ficam fora do ar" : ""}`;
    $("#tvGrade").innerHTML = v.slice(0, 400).map((c, i) => `<button data-i="${i}">${c.logo ? `<img src="${esc(c.logo)}" loading="lazy" onerror="this.outerHTML='<div class=sem>${esc(c.nome.slice(0, 2).toUpperCase())}</div>'">` : `<div class="sem">${esc(c.nome.slice(0, 2).toUpperCase())}</div>`}<span>${esc(c.nome)}</span><small>${esc([c.q, c.instavel ? "⚠" : ""].filter(Boolean).join(" "))}</small>${favs.has(c.nome.toLowerCase()) ? '<span class="fav">⭐</span>' : ""}</button>`).join("");
    $("#tvGrade").querySelectorAll("[data-i]").forEach(b => {
      const c = v[Number(b.dataset.i)]; let t = null, longo = false;
      const down = () => { longo = false; t = setTimeout(() => { longo = true; this.favoritar(c); }, 650); };
      const up = () => clearTimeout(t);
      b.addEventListener("touchstart", down, { passive: true }); b.addEventListener("touchend", up); b.addEventListener("mousedown", down); b.addEventListener("mouseup", up);
      b.addEventListener("keydown", e => { if (e.key === "Enter" && e.repeat && !longo) { longo = true; this.favoritar(c); } });
      b.onclick = () => { if (longo) return; this.tocar(v, Number(b.dataset.i)); };
    });
  },
  favoritar(c) {
    let f = this.favs(); const k = c.nome.toLowerCase();
    if (f.some(x => x.nome.toLowerCase() === k)) { f = f.filter(x => x.nome.toLowerCase() !== k); toast("tirei dos favoritos"); }
    else { f.push({ nome: c.nome, logo: c.logo, grupo: c.grupo, q: c.q, instavel: c.instavel, urls: c.urls }); toast("⭐ " + c.nome + " nos favoritos"); }
    store.set("tv_favs", JSON.stringify(f.slice(-200))); if (this.lista === "fav") this.canais = f; this.render();
  },
  async tocar(lista, i) {
    const c = lista[i]; if (!c) return;
    store.set("tv_ultimo", c.nome);
    if (N.on()) {
      const ini = Math.max(0, i - 150), fatia = lista.slice(ini, i + 150);
      try { await N.call("DarkNative", "tocarTV", { canais: fatia.map(x => ({ nome: x.nome, urls: x.urls })), index: i - ini }); } catch (e) { toast("❌ " + (e.message || e)); }
      return `📺 colocando ${c.nome}`;
    }
    const v = $("#tvVideo"); v.classList.remove("hidden"); v.src = c.urls[0]; v.play().catch(() => {}); toast("📺 " + c.nome); return `📺 colocando ${c.nome}`;
  },
  async porNome(nome) {
    const n = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9+ ]/g, " ").replace(/\s+/g, " ").trim();
    const q = n(nome); if (!q) return "📺 qual canal?";
    const sc = x => { x = n(x); const xs = x.replace(/ /g, ""), qs = q.replace(/ /g, ""); return x === q || xs === qs ? 100 : x.startsWith(q) || xs.startsWith(qs) ? 80 : (" " + x + " ").includes(" " + q + " ") ? 60 : x.includes(q) || xs.includes(qs) ? 40 : 0; };
    let ba = null, bas = 0; for (const a of this.ativos("atalhos")) for (const x of a.atalhos) { const s = sc(x.nome); if (s > bas) { bas = s; ba = x; } }
    if (ba && bas >= 80) return this.atalho(ba);
    let pool = [...this.favs()]; for (const a of this.ativos("canais")) { try { pool = pool.concat(await this.canaisDe(a)); } catch (_) {} }
    let best = null, bs = 0; for (const c of pool) { const s = sc(c.nome) - (c.instavel ? 5 : 0); if (s > bs) { bs = s; best = c; } }
    if (ba && bas >= bs) return this.atalho(ba);
    if (!best) return `📺 não achei "${nome}" nos addons`;
    const lista = pool.filter(c => c.grupo === best.grupo); return this.tocar(lista, lista.indexOf(best));
  },
  // ---------- addons ----------
  repos() { return this._get("tv_repos", []); },
  renderRepos() {
    const rs = this.repos(), inst = this.instalados();
    $("#tvRepoList").innerHTML = rs.length ? rs.map((r, i) => `<div style="flex-direction:column;align-items:stretch"><div style="display:flex;align-items:center"><span style="flex:1"><b>📦 ${esc(r.nome)}</b><br><small class="muted">${esc(r.desc || "")} • ${r.addons.length} addon${r.addons.length === 1 ? "" : "s"}</small></span><button class="btn" data-rup="${i}" title="atualizar">🔄</button><button class="btn" data-rrm="${i}" title="remover">🗑️</button></div>${r.addons.map((x, k) => { const ja = inst.some(a => (x.url && (a.url === x.url || a.fonte === x.url)) || (a.repo === r.id && a.nome === String(x.nome).slice(0, 40))); return `<div style="display:flex;align-items:center;margin:6px 0 0 14px"><span style="flex:1">${esc(x.nome || "addon")}<br><small class="muted">${esc(x.desc || "")}</small></span>${ja ? `<small class="muted">instalado ✓</small>` : `<button class="btn p" data-rin="${i}:${k}">Instalar</button>`}</div>`; }).join("")}</div>`).join("") : `<div class="muted">nenhum repositório ainda — instala um pelo link aqui em cima</div>`;
    $("#tvRepoList").querySelectorAll("[data-rin]").forEach(b => b.onclick = () => busy(b, async () => { const [i, k] = b.dataset.rin.split(":").map(Number); const r = this.repos()[i]; const x = r.addons[k]; const a = x.url ? await this.instalarDe(x.url, "", "", r.id) : this.instalarObj(x, r.url + "#" + k, "", r.id); toast(`🧩 ${a.nome} instalado`); this.renderRepos(); }).catch(() => {}));
    $("#tvRepoList").querySelectorAll("[data-rrm]").forEach(b => b.onclick = () => { const rs = this.repos(); if (!confirm(`Remover o repositório ${rs[b.dataset.rrm].nome}? (os addons que você instalou dele continuam)`)) return; rs.splice(b.dataset.rrm, 1); store.set("tv_repos", JSON.stringify(rs)); this.renderRepos(); });
    $("#tvRepoList").querySelectorAll("[data-rup]").forEach(b => b.onclick = () => busy(b, async () => { const r = this.repos()[b.dataset.rup]; await this.instalarDe(r.url); toast("🔄 repositório atualizado"); }).catch(() => {}));
  },
  renderAddons() {
    this.renderRepos();
    const l = this.instalados();
    $("#tvAddonList").innerHTML = l.map((a, i) => `<div style="align-items:center"><span style="flex:1"><b>${esc(a.nome || a.id)}</b><br><small class="muted">${esc(a.desc || (a.tipo === "canais" ? "canais" : "atalhos"))}${a.versao ? " • v" + esc(a.versao) : ""}${a.padrao ? " • já vem no Dark" : ""}</small></span>${a.url && !a.padrao ? `<button class="btn" data-up="${i}" title="atualizar">🔄</button>` : ""}${!a.padrao ? `<button class="btn" data-rm="${i}" title="remover">🗑️</button>` : ""}<label class="switch"><input type="checkbox" data-on="${i}" ${a.on ? "checked" : ""}><i></i></label></div>`).join("");
    $("#tvAddonList").querySelectorAll("[data-on]").forEach(x => x.onchange = () => { const l = this.instalados(); l[x.dataset.on].on = x.checked; this.salvar(l); toast(x.checked ? "addon ligado" : "addon desligado"); });
    $("#tvAddonList").querySelectorAll("[data-rm]").forEach(x => x.onclick = () => { const l = this.instalados(); const a = l[x.dataset.rm]; if (!confirm(`Remover o addon ${a.nome}?`)) return; l.splice(x.dataset.rm, 1); this.salvar(l); store.del("tv_cache_" + a.id); delete this.cache[a.id]; if (this.lista === a.id) { this.lista = "br"; this.canais = []; } this.renderAddons(); toast("addon removido"); });
    $("#tvAddonList").querySelectorAll("[data-up]").forEach(x => x.onclick = () => busy(x, async () => { const l = this.instalados(); const a = l[x.dataset.up]; const novo = await this.instalarDe(a.url, a.nome, a.id); toast(`🔄 ${novo.nome} atualizado`); }).catch(() => {}));
  },
  // lê um .zip: no app quem abre é o Android (DarkZip); no navegador, o próprio JS
  async lerZip(url) {
    if (N.on()) { const r = await N.call("DarkNative", "baixarZip", { url }); return { arquivos: r.arquivos || {}, outros: r.outros || [] }; }
    const r = await fetch(url); if (!r.ok) throw new Error("o link respondeu " + r.status);
    const buf = new Uint8Array(await r.arrayBuffer()), dv = new DataView(buf.buffer);
    let e = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("isso não é um .zip válido");
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const arquivos = {}, outros = [];
    if (n > 300) throw new Error("zip com arquivos demais");
    for (let k = 0; k < n; k++) {
      const met = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), usz = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const nome = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)).replace(/\\/g, "/").replace(/^\/+/, ""); p += 46 + nl + xl + cl;
      if (nome.endsWith("/") || nome.includes("..")) continue;
      if (!/\.(json|m3u8?|txt|xml|py|md)$/i.test(nome)) { outros.push(nome); continue; }
      if (usz > 3 * 1024 * 1024) throw new Error("arquivo grande demais no zip: " + nome);
      const ini = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true); const raw = buf.subarray(ini, ini + csz);
      const dados = met === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
      arquivos[nome] = new TextDecoder().decode(dados);
    }
    return { arquivos, outros };
  },
  // instala a partir de um link: .zip, .m3u, addon .json ou repositório .json
  async instalarDe(url, nome = "", id = "", repo = "") {
    if (/\.zip(\?|#|$)/i.test(url)) {
      const { arquivos, outros } = await this.lerZip(url);
      const nomes = [...Object.keys(arquivos), ...outros];
      if (nomes.some(f => /(^|\/)addon\.xml$/i.test(f)) || nomes.some(f => /\.pyc?$/i.test(f))) throw new Error("isso é addon do Kodi (feito em Python): só roda dentro do Kodi, não no Dark");
      const pega = rx => Object.keys(arquivos).filter(f => rx.test(f)).sort((x, y) => x.split("/").length - y.split("/").length)[0];
      const fj = pega(/(^|\/)(addon|repo|repositorio)\.json$/i) || pega(/\.json$/i);
      if (fj) {
        let j; try { j = JSON.parse(arquivos[fj]); } catch (_) { throw new Error(fj + " dentro do zip está com erro"); }
        if (j && j.m3u && !/^https?:\/\//i.test(j.m3u)) { const base = fj.includes("/") ? fj.slice(0, fj.lastIndexOf("/") + 1) : ""; const t = arquivos[base + j.m3u] ?? arquivos[j.m3u]; if (t == null) throw new Error("o zip não tem o arquivo " + j.m3u); j = { ...j, m3u: undefined, m3uTexto: t }; }
        return this.instalarObj(j, url, nome, repo, id);
      }
      const fm = pega(/\.m3u8?$/i); if (fm) return this.instalarObj({ nome: nome || "📁 " + fm.split("/").pop(), m3uTexto: arquivos[fm] }, url, nome, repo, id);
      throw new Error("o zip não tem addon.json nem lista .m3u");
    }
    const txt = await this.baixar(url);
    if (/^\s*#EXTM3U|#EXTINF/i.test(txt)) { const n = this.parse(txt).length; if (!n) throw new Error("lista sem canais"); return this.salvarAddon({ nome: nome || "📁 " + (url.split("/").pop().replace(/\?.*$/, "") || "Lista"), tipo: "canais", url, desc: `lista M3U • ${n} canais`, repo }, url, id); }
    let j; try { j = JSON.parse(txt); } catch (_) { if (/<addon[\s>]/i.test(txt)) throw new Error("isso é addon/repositório do Kodi: só roda dentro do Kodi, não no Dark"); throw new Error("esse link não é addon (.json/.zip), repositório nem lista .m3u"); }
    return this.instalarObj(j, url, nome, repo, id);
  },
  // objeto já lido: repositório {repositorio, addons:[…]} ou addon {nome, m3u|m3uTexto|canais|atalhos}
  instalarObj(j, url, nome = "", repo = "", id = "") {
    if (!j || typeof j !== "object") throw new Error("addon inválido");
    if (j.repositorio || Array.isArray(j.addons)) {
      const addons = (j.addons || []).filter(x => x && (x.url ? /^https?:\/\//i.test(x.url) : x.nome)).slice(0, 100).map(x => x.url ? { nome: String(x.nome || x.url.split("/").pop()).slice(0, 40), desc: String(x.desc || "").slice(0, 80), url: x.url } : x);
      if (!addons.length) throw new Error("repositório vazio");
      const rs = this.repos(); const ex = rs.findIndex(r => r.url === url);
      const r = { id: ex >= 0 ? rs[ex].id : "r" + Date.now(), nome: String(j.repositorio || j.nome || "Repositório").slice(0, 40), desc: String(j.desc || "").slice(0, 80), url, addons };
      if (ex >= 0) rs[ex] = r; else rs.push(r); store.set("tv_repos", JSON.stringify(rs)); this.renderAddons();
      return { nome: "repositório " + r.nome, repo: true };
    }
    if (!j.nome && !nome) throw new Error("addon sem nome");
    const at = Array.isArray(j.atalhos) ? j.atalhos.filter(x => x && x.nome && /^https?:\/\//i.test(x.url || "")).slice(0, 60).map(x => ({ nome: String(x.nome).slice(0, 40), icone: String(x.icone || "").slice(0, 4), url: x.url, app: String(x.app || "").replace(/[^\w.,]/g, ""), desc: String(x.desc || "").slice(0, 60) })) : [];
    const cn = Array.isArray(j.canais) ? j.canais.filter(x => x && x.nome && /^(https?|rtmp|rtsp):\/\//i.test(x.url || "")).slice(0, 3000) : null;
    let a; const base = { nome: String(nome || j.nome).slice(0, 40), desc: String(j.desc || "").slice(0, 80), versao: String(j.versao || "").slice(0, 12), repo };
    if (j.m3uTexto) { const n = this.parse(j.m3uTexto).length; if (!n) throw new Error("lista do addon sem canais"); if (j.m3uTexto.length > 2.5e6) throw new Error("lista grande demais pra guardar no app"); a = { ...base, tipo: "canais", m3uTexto: j.m3uTexto, desc: base.desc || `${n} canais`, url }; }
    else if (j.m3u && /^https?:\/\//i.test(j.m3u)) a = { ...base, tipo: "canais", url: j.m3u, fonte: url };
    else if (cn && cn.length) a = { ...base, tipo: "canais", canais: cn, desc: base.desc || `${cn.length} canais`, url };
    else if (at.length) a = { ...base, tipo: "atalhos", atalhos: at, url };
    else throw new Error("addon vazio");
    return this.salvarAddon(a, url, id);
  },
  salvarAddon(a, url, id = "") {
    const l = this.instalados(); const ex = id ? l.findIndex(x => x.id === id) : l.findIndex(x => !x.padrao && (x.url === url || x.fonte === url));
    a.id = ex >= 0 ? l[ex].id : "a" + Date.now() + Math.floor(Math.random() * 1e3); a.on = true; a.url = a.url || url;
    if (ex >= 0) l[ex] = a; else l.push(a);
    store.del("tv_cache_" + a.id); delete this.cache[a.id];
    try { this.salvar(l); } catch (_) { throw new Error("sem espaço no app pra esse addon"); }
    this.renderAddons();
    return a;
  },
};
document.querySelectorAll("#tvAbas button").forEach(b => b.onclick = () => TVI.ver(b.dataset.v));
$("#tvBusca").oninput = () => TVI.render();
$("#tvAdd").onclick = () => busy($("#tvAdd"), async () => {
  const url = $("#tvUrl").value.trim(), nome = $("#tvNome").value.trim();
  if (!/^https?:\/\//i.test(url)) return toast("cola um link começando com http");
  const a = await TVI.instalarDe(url, nome); $("#tvUrl").value = ""; $("#tvNome").value = ""; toast(a.repo === true ? `📦 ${a.nome} adicionado — escolhe os addons dele aqui embaixo` : `🧩 addon ${a.nome} instalado`, 3500);
}).catch(() => {});
