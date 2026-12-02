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
    const m = /^dark1\.([A-Za-z0-9_-]{40,})\.([A-Za-z0-9_-]+)$/.exec(String(code).trim().replace(/\s+/g, ""));
    if (!m) throw new Error("código inválido");
    const raw = unb64u(m[1]); if (raw.length !== 32) throw new Error("código inválido");
    this.relay = dec.decode(unb64u(m[2])).replace(/\/+$/, "");
    this.key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", concat(enc.encode("dark-app-v1:"), raw)))).map(x => x.toString(16).padStart(2, "0")).join("");
    this.T = { cmd: `dark_${h.slice(0, 22)}_c`, res: `dark_${h.slice(22, 44)}_r` };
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
  listen() {
    try { this.es?.close(); } catch (_) {}
    const es = new EventSource(`${this.relay}/${this.T.res}/sse?since=${Math.floor(Date.now() / 1000) - 30}`);
    this.es = es;
    es.onopen = () => setConn(true);
    es.onerror = () => setConn(false);
    es.onmessage = async ev => {
      this.lastRx = Date.now(); setConn(true);
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.event && m.event !== "message") return;
      let res;
      try {
        if (m.attachment?.url) { const r = await fetch(m.attachment.url); res = await this.open(new Uint8Array(await r.arrayBuffer()), this.T.res); }
        else res = await this.open(unb64u(m.message), this.T.res);
      } catch (_) { return; }
      const p = this.pending.get(res.id); if (!p) return;
      this.pending.delete(res.id); clearTimeout(p.timer);
      res.ok ? p.ok(res.data) : p.no(new Error(res.error || "erro"));
    };
  },
  async send(op, args = {}, { timeout = 60000 } = {}) {
    if (!this.key) throw new Error("não conectado");
    const id = b64u(crypto.getRandomValues(new Uint8Array(9)));
    const sealed = await this.seal({ id, op, args, ts: Date.now(), v: 1 }, this.T.cmd);
    const body = b64u(sealed);
    const wait = new Promise((ok, no) => { const timer = setTimeout(() => { this.pending.delete(id); no(new Error("o Dark não respondeu (tá ligado?)")); }, timeout); this.pending.set(id, { ok, no, timer }); });
    wait.catch(() => {});
    let r;
    try {
      r = body.length <= 3500
        ? await fetch(`${this.relay}/${this.T.cmd}`, { method: "POST", body })
        : await fetch(`${this.relay}/${this.T.cmd}`, { method: "PUT", body: sealed, headers: { Filename: "c.bin", "X-Message": "att" } });
    } catch (e) { r = { ok: false, status: 0 }; }
    if (!r.ok) {
      const p = this.pending.get(id); if (p) { clearTimeout(p.timer); this.pending.delete(id); }
      throw new Error(r.status === 429 ? "muitos pedidos, espera uns segundos" : r.status ? `falha no envio (${r.status})` : "sem internet");
    }
    return wait;
  },
};

// ================= UI =================
const toast = (t, ms = 2600) => { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), ms); };
function setConn(on) { $("#connDot").className = "dot " + (on ? "on" : "off"); $("#connTxt").textContent = on ? "conectado" : "sem conexão"; }
const store = { get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} }, del: k => { try { localStorage.removeItem(k); } catch (_) {} } };
const fmtUp = ms => { const m = Math.floor(ms / 60000); return m < 60 ? `${m}min` : m < 1440 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${Math.floor(m / 1440)}d`; };
const fmtT = ms => { const s = Math.floor((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function busy(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { toast("❌ " + e.message); throw e; } finally { if (btn) btn.disabled = false; } }
const NOTE = `<svg width="30" height="30" viewBox="0 0 24 24" fill="#8b5cf6"><path d="M9 3v10.6A4 4 0 1 0 11 17V7h6V3z"/></svg>`;

let tab = "painel";
function go(t) {
  tab = t;
  document.querySelectorAll("main>section").forEach(s => s.classList.toggle("hidden", s.dataset.tab !== t));
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("sel", b.dataset.go === t));
  if (t === "painel") loadStatus(); if (t === "musica") loadMusic(); if (t === "servidor") loadChannels();
  if (t === "chat") setTimeout(() => $("#main").scrollTop = 1e9, 50);
}
document.querySelectorAll("nav button").forEach(b => b.onclick = () => go(b.dataset.go));

// ---------- painel ----------
async function loadStatus() {
  try {
    const s = await Ponte.send("status", {}, { timeout: 25000 });
    $("#botName").textContent = s.bot || "Dark";
    if (s.avatar) $("#botAvatar").innerHTML = `<img src="${esc(s.avatar)}" alt="">`;
    $("#sPing").textContent = s.ping >= 0 ? s.ping + "ms" : "–"; $("#sUp").textContent = fmtUp(s.uptime); $("#sRam").textContent = s.ramMB + "MB";
    $("#sServer").textContent = s.server ? `${s.server.name} • ${s.server.members} membros${s.voice ? " • na call " + s.voice : ""}` : "";
    $("#iaList").innerHTML = (s.ia || []).map(x => `<div><span style="flex:1">${esc(x.label)}</span><label class="switch"><input type="checkbox" data-g="${esc(x.guildId)}" ${x.on ? "checked" : ""}><i></i></label></div>`).join("") || `<div class="muted">sem servidores</div>`;
    $("#iaList").querySelectorAll("input").forEach(i => i.onchange = () => busy(null, async () => { await Ponte.send("ia", { guildId: i.dataset.g, on: i.checked }); toast(i.checked ? "🟢 IA ligada" : "🔴 IA desligada"); }).catch(() => { i.checked = !i.checked; }));
    renderMini(s.music);
  } catch (e) { toast("❌ " + e.message); }
}
function renderMini(m) { $("#miniNp").innerHTML = m?.current ? `<b>${esc(m.current.title)}</b><br><span class="muted">${esc(m.current.author)}${m.paused ? " • pausado" : ""}</span>` : `<span class="muted">nada tocando</span>`; }
$("#logBtn").onclick = () => busy($("#logBtn"), async () => {
  const r = await Ponte.send("logs", { n: 150, filtro: $("#logFilter").value });
  const el = $("#logs");
  el.innerHTML = r.lines.map(l => `<div class="${l.l === "error" ? "e" : l.l === "warn" ? "w" : ""}">${new Date(l.t).toLocaleTimeString("pt-BR")} ${esc(l.m)}</div>`).join("") || "sem logs";
  el.scrollTop = 1e9;
}).catch(() => {});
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
    bubble("dk", r.reply); saveHist("dk", r.reply);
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
  $("#queue").innerHTML = (m.list || []).map(x => `<div data-n="${x.n}"><span class="n">${x.n}</span><span style="flex:1;min-width:0" class="${x.now ? "now" : ""}">${esc(x.title)}<br><span class="muted">${esc(x.author)} • ${fmtT(x.ms)}</span></span>${x.now ? "▶" : ""}</div>`).join("") || `<div class="muted">vazia</div>`;
  $("#queue").querySelectorAll("[data-n]").forEach(d => d.onclick = () => music(`pular para música ${d.dataset.n}`));
}
async function loadMusic() {
  try {
    const r = await Ponte.send("musicaInfo", {}, { timeout: 25000 });
    renderMusic(r.info);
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
  go("painel");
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
(function boot() { const code = store.get("dark_code"); if (code) start(code).catch(() => $("#pair").classList.remove("hidden")); else $("#pair").classList.remove("hidden"); })();
