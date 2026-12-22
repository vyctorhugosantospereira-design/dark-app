"use strict";
// ================= novidades do app: cassino, futebol do dia, pix, episódios, calls, personalizar, versão, PC =================
const NO_PC = !N.on() && location.hostname === "127.0.0.1"; // aberto pelo DarkPC.exe
if (!N.on()) document.body.classList.add("pc");

// ---------- 🧩 personalizar ----------
const ABAS = Array.from(document.querySelectorAll("#nav button")).map(b => ({ id: b.dataset.go, nome: b.textContent.trim() }));
const persLe = () => { try { return JSON.parse(store.get("dark_pers") || "{}"); } catch (_) { return {}; } };
let pers = persLe();
function persSalva(p) { pers = Object.assign({}, pers, p); store.set("dark_pers", JSON.stringify(pers)); persAplica(); }
function persAplica() {
  const fora = pers.fora || [];
  document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("hidden", fora.includes(b.dataset.go)));
  document.body.style.zoom = pers.letra || 1; // letra maior/menor
  $("#app").style.height = pers.letra && pers.letra !== 1 ? (100 / pers.letra) + "vh" : "";
  $("#persAbas").innerHTML = ABAS.map(a => `<button class="chip${fora.includes(a.id) ? "" : " sel"}" data-pa="${a.id}" ${a.id === "painel" ? "disabled" : ""}>${esc(a.nome)}</button>`).join("");
  $("#persInicio").innerHTML = ABAS.filter(a => !fora.includes(a.id)).map(a => `<option value="${a.id}" ${a.id === (pers.inicio || "painel") ? "selected" : ""}>${esc(a.nome)}</option>`).join("");
  document.querySelectorAll("#persLetra [data-z]").forEach(b => b.classList.toggle("sel", Number(b.dataset.z) === (pers.letra || 1)));
}
function abaInicial() { return pers.inicio && !(pers.fora || []).includes(pers.inicio) && ABAS.some(a => a.id === pers.inicio) ? pers.inicio : "painel"; }
$("#persAbas").onclick = e => { const b = e.target.closest("[data-pa]"); if (!b || b.disabled) return; const f = new Set(pers.fora || []); if (f.has(b.dataset.pa)) f.delete(b.dataset.pa); else f.add(b.dataset.pa); persSalva({ fora: Array.from(f) }); };
$("#persInicio").onchange = e => persSalva({ inicio: e.target.value });
$("#persLetra").onclick = e => { const b = e.target.closest("[data-z]"); if (b) persSalva({ letra: Number(b.dataset.z) }); };
persAplica();

// ---------- 🆕 aviso de versão nova ----------
const VERSAO = Number(window.DARK_VERSAO) || 0;
$("#versaoTxt").textContent = VERSAO ? `versão 1.0.${VERSAO}` : "versão de teste";
async function checaVersao() {
  if (!VERSAO) return;
  try {
    let v = Number(store.get("dark_ult_v")) || 0;
    if (Date.now() - Number(store.get("dark_ult_v_em") || 0) > 3 * 3600e3) {
      const r = await fetch("https://api.github.com/repos/vyctorhugosantospereira-design/dark-app/releases/latest"); if (!r.ok) return;
      v = Number(String((await r.json()).tag_name || "").split(".").pop()) || 0; store.set("dark_ult_v", v); store.set("dark_ult_v_em", Date.now());
    }
    if (v <= VERSAO) return $("#novaVersao").classList.add("hidden");
    $("#novaVersao").innerHTML = `<h2>🆕 Tem versão nova do app</h2><div class="muted">você tá na 1.0.${VERSAO} e já saiu a 1.0.${v}</div><button class="btn p wide" id="baixaNova" style="margin-top:10px">⬇️ Baixar</button>`;
    $("#novaVersao").classList.remove("hidden");
    $("#baixaNova").onclick = () => window.open(`https://github.com/vyctorhugosantospereira-design/dark-app/releases/latest/download/${N.on() ? "Dark.apk" : "DarkPC.exe"}`, "_blank");
  } catch (_) {}
}

// ---------- 🎧 quem tá nas calls ----------
async function loadCalls() {
  try {
    const r = await Ponte.send("widget", {}, { timeout: 20000 });
    $("#callsBox").innerHTML = (r.calls || []).map(c => `<div style="margin-bottom:8px"><b style="color:var(--txt)">🔊 ${esc(c.nome)}</b><br>${c.pessoas.map(p => `${p.mudo ? "🔇" : "🎙️"} ${esc(p.nome)}${p.eu ? " (você)" : ""}`).join(" • ")}${c.mais ? ` • +${c.mais}` : ""}</div>`).join("") || "ninguém em call agora";
  } catch (e) { $("#callsBox").textContent = "❌ " + e.message; }
}

// ---------- 💸 pix ----------
$("#pixQuem").oninput = () => carregaMembros($("#pixQuem").value);
$("#pixBtn").onclick = () => busy($("#pixBtn"), async () => {
  const alvo = idDoMembro($("#pixQuem").value), v = Math.floor(Number($("#pixV").value));
  if (!alvo) return toast("escolhe a pessoa da lista"); if (!(v >= 1)) return toast("quanto?");
  if (!confirm(`Mandar ${fmtN(v)} DarkCoins pra ${$("#pixQuem").value.trim()}?`)) return;
  const r = await Ponte.send("pix", { alvo, v }, { timeout: 25000 }); toast(r.msg, 4000); $("#pixV").value = ""; loadCoins();
}).catch(() => {});

// ---------- 🎰 cassino ----------
let kFut = null, kDia = "hoje", kSel = null;
async function loadCassino() {
  try {
    const r = await Ponte.send("cassinoInfo", {}, { timeout: 20000 });
    $("#kSaldo").textContent = "💰 " + fmtN(r.saldo); $("#kJack").textContent = fmtN(r.jackpot); $("#kBanca").textContent = fmtN(r.banca);
    $("#kOnline").innerHTML = r.online.map(o => `<div style="padding:4px 0"><span class="pessoinha">${o.av ? `<img src="${esc(o.av)}" alt="">` : ""}<b style="color:var(--txt)">${esc(o.nome)}</b></span> ${esc(o.jogo || "no lobby")}</div>`).join("") || "ninguém no cassino agora";
    $("#kFeed").innerHTML = r.feed.map(f => `<div><span style="flex:1">${esc(f.nome)}<br><small class="muted">${esc(f.nomeJogo)}</small></span><b style="color:var(--ok)">+${fmtN(f.v)}</b></div>`).join("") || `<div class="muted">ninguém ganhou ainda</div>`;
  } catch (e) { $("#kSaldo").textContent = "–"; $("#kOnline").textContent = "❌ " + e.message; }
}
async function abrirCassino(fora) {
  const { url } = await Ponte.send("cassinoEntrar", {}, { timeout: 20000 });
  if (fora) { fecharCassino(); window.open(url, "_blank"); return; }
  const velho = $("#cassinoTela iframe"); if (velho) velho.remove();
  const f = document.createElement("iframe"); f.allow = "autoplay; fullscreen; display-capture; clipboard-write"; f.src = url; $("#cassinoTela").appendChild(f); $("#cassinoTela").classList.add("on");
}
function fecharCassino() { const f = $("#cassinoTela iframe"); if (f) f.remove(); $("#cassinoTela").classList.remove("on"); if (tab === "cassino") loadCassino(); }
$("#cassinoAbrir").onclick = () => busy($("#cassinoAbrir"), () => abrirCassino(false)).catch(() => {});
$("#cassinoFora").onclick = () => busy($("#cassinoFora"), () => abrirCassino(true)).catch(() => {});
$("#cassinoFechar").onclick = fecharCassino;

// ⚽ futebol do dia
const oddT = o => String(o).replace(".", ",");
async function loadFutDia() { try { kFut = await Ponte.send("futDia", {}, { timeout: 25000 }); renderFutDia(); } catch (e) { $("#kJogos").textContent = "❌ " + e.message; } }
function renderFutDia() {
  const d = kFut; if (!d) return; const hoje = new Date(d.agora - 3 * 3600e3).toISOString().slice(0, 10).replace(/-/g, ""); const q = $("#kBusca").value.trim().toLowerCase();
  document.querySelectorAll("#kDias [data-kd]").forEach(b => b.classList.toggle("sel", b.dataset.kd === kDia));
  const js = d.jogos.filter(j => (kDia === "vivo" ? j.estado === "in" : kDia === "hoje" ? j.dia === hoje : j.dia !== hoje && j.estado !== "in") && (!q || `${j.casa.nome} ${j.fora.nome} ${j.liga}`.toLowerCase().includes(q)));
  const hora = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  $("#kJogos").innerHTML = js.map(j => {
    const aberto = j.estado === "pre" && j.inicio > Date.now(), vivo = j.estado === "in", tem = j.casa.gols != null && !aberto;
    const bt = (p, n) => `<button class="btn${kSel && kSel.id === j.id && kSel.p === p ? " sel" : ""}" data-kj="${esc(j.id)}" data-kp="${p}" ${aberto ? "" : "disabled"}><small>${n}</small>${oddT(j.odds[p])}</button>`;
    return `<div class="fjogo" style="color:var(--txt)"><div class="tms">${j.casa.logo ? `<img src="${esc(j.casa.logo)}" alt="" loading="lazy">` : ""}<span>${esc(j.casa.nome)}</span><b>${tem ? `${j.casa.gols} x ${j.fora.gols}` : hora(j.inicio)}</b><span>${esc(j.fora.nome)}</span>${j.fora.logo ? `<img src="${esc(j.fora.logo)}" alt="" loading="lazy">` : ""}</div>
      <div class="meio${vivo ? " v" : ""}">${esc(j.liga)}${vivo ? ` • 🔴 ${esc(j.relogio)}` : j.estado === "cancelado" ? " • adiado" : j.estado === "post" ? " • encerrado" : ""}</div>
      <div class="odds">${bt("casa", "Casa")}${bt("empate", "Empate")}${bt("fora", "Fora")}</div>
      ${kSel && kSel.id === j.id ? `<div class="row" style="margin-top:8px"><input id="kV" type="number" inputmode="numeric" min="10" value="${esc(store.get("dark_ap") || 100)}"><button class="btn p" id="kAposta" style="white-space:nowrap">Apostar</button></div><div class="muted" id="kPode" style="font-size:12px;margin-top:4px"></div>` : ""}</div>`;
  }).join("") || (kDia === "vivo" ? "nenhum jogo rolando agora" : "nenhum jogo encontrado");
  const v = $("#kV"); if (v) { const j = d.jogos.find(x => x.id === kSel.id); const m = () => { $("#kPode").textContent = `se acertar, recebe ${fmtN(Math.floor(Number(v.value || 0) * j.odds[kSel.p]))} DarkCoins`; }; v.oninput = m; m(); $("#kAposta").onclick = apostaFut; }
  const nome = a => a.palpite === "empate" ? "empate" : a.jogo.split(" x ")[a.palpite === "casa" ? 0 : 1];
  $("#kMinhas").innerHTML = d.minhas.map(a => `<div><span style="flex:1"><b>${esc(a.jogo)}</b><br><small class="muted">${esc(nome(a))} • ${oddT(a.odd)}x${a.fim && a.fim.placar ? ` • ${esc(a.fim.placar)}` : ""}</small></span><span style="text-align:right">${fmtN(a.v)}<br><small>${!a.fim ? "⏳ aberta" : a.fim.res === "devolvido" ? "devolvida" : a.fim.ganho > 0 ? `<span style="color:var(--ok)">+${fmtN(a.fim.ganho)}</span>` : `<span style="color:var(--bad)">perdeu</span>`}</small></span></div>`).join("") || `<div class="muted">nenhuma aposta ainda</div>`;
}
async function apostaFut() {
  const v = Math.floor(Number($("#kV").value)); if (!(v >= 10)) return toast("aposta mínima: 10"); store.set("dark_ap", v);
  await busy($("#kAposta"), async () => { const r = await Ponte.send("futDiaApostar", { jogoId: kSel.id, palpite: kSel.p, v }, { timeout: 25000 }); toast(r.msg, 4000); kSel = null; kFut = r; $("#kSaldo").textContent = "💰 " + fmtN(r.saldo); renderFutDia(); }).catch(() => {});
}
$("#kDias").onclick = e => { const b = e.target.closest("[data-kd]"); if (b) { kDia = b.dataset.kd; renderFutDia(); } };
$("#kBusca").oninput = renderFutDia;
$("#kJogos").onclick = e => { const b = e.target.closest("[data-kj]"); if (!b || b.disabled) return; kSel = kSel && kSel.id === b.dataset.kj && kSel.p === b.dataset.kp ? null : { id: b.dataset.kj, p: b.dataset.kp }; renderFutDia(); };

// ---------- 📺 episódios ----------
async function loadEps() {
  try {
    const r = await Ponte.send("episodios", {}, { timeout: 25000 });
    $("#epsLista").innerHTML = r.lista.map(e => `<div class="ep"><video controls playsinline preload="none" src="${esc(e.url)}"></video><b style="color:var(--txt)">${esc(e.titulo)}</b><br><small>${esc(fmtWhen(e.t))}</small></div>`).join("") || "nenhum episódio ainda";
  } catch (e) { $("#epsLista").textContent = "❌ " + e.message; }
}

// ---------- 💬 sugestões no chat ----------
const SUGEST = ["quem tá na call?", "me lembra amanhã às 20h de ", "toca ", "liga o pc", "me dá um resumo do servidor", "que horas são os jogos de hoje?", "me conta uma piada", "traduz pro inglês: "];
$("#sugest").innerHTML = SUGEST.map((x, i) => `<button class="chip" data-sg="${i}">${esc(x.trim())}${x.endsWith(" ") ? "…" : ""}</button>`).join("") + `<button class="chip" id="limpaChat">🧹 limpar conversa</button>`;
$("#sugest").onclick = e => {
  if (e.target.id === "limpaChat") { if (confirm("Apagar a conversa deste aparelho?")) { hist.length = 0; store.del("dark_chat"); $("#msgs").innerHTML = ""; } return; }
  const b = e.target.closest("[data-sg]"); if (!b) return; const t = SUGEST[b.dataset.sg]; $("#chatIn").value = t; if (t.endsWith(" ")) $("#chatIn").focus(); else sendText();
};

// ---------- o que carregar em cada aba ----------
function abriuAba(t) { if (t === "painel") { loadCalls(); checaVersao(); } if (t === "cassino") { loadCassino(); loadFutDia(); } }
setInterval(() => { if (document.hidden || !Ponte.key) return; if (tab === "painel") loadCalls(); if (tab === "cassino" && !$("#cassinoTela").classList.contains("on") && !kSel) { loadCassino(); loadFutDia(); } }, 45000);

// ---------- 🖥️ PC: avisos do Windows e atalhos de teclado ----------
$("#optWin").checked = store.get("dark_win") === "1";
$("#optWin").onchange = async e => {
  if (e.target.checked && window.Notification && Notification.permission !== "granted") await Notification.requestPermission();
  const ok = e.target.checked && window.Notification && Notification.permission === "granted"; if (e.target.checked && !ok) toast("o Windows não liberou os avisos"); e.target.checked = ok; store.set("dark_win", ok ? "1" : "0");
};
{ const pVelho = onPush; onPush = function (p) { pVelho(p); if (!N.on() && store.get("dark_win") === "1" && window.Notification && Notification.permission === "granted") try { new Notification(p.title, { body: p.body }); } catch (_) {} }; }
if (!N.on()) {
  document.addEventListener("keydown", e => {
    if (!Ponte.key) return;
    if (e.key === "Escape" && $("#cassinoTela").classList.contains("on")) return fecharCassino();
    if (e.ctrlKey && /^[1-9]$/.test(e.key)) { const b = Array.from(document.querySelectorAll("#nav button:not(.hidden)"))[e.key - 1]; if (b) { e.preventDefault(); go(b.dataset.go); } }
    if (e.ctrlKey && e.key.toLowerCase() === "k") { e.preventDefault(); go("chat"); setTimeout(() => $("#chatIn").focus(), 80); }
  });
  document.querySelectorAll("#nav button").forEach((b, i) => { if (i < 9) b.title = `Ctrl+${i + 1}`; });
  $("#chatIn").placeholder = "fala com o Dark… (Ctrl+K abre aqui)";
}

window.__darkOk = true;
(function boot() { const code = store.get("dark_code"); if (!code && store.get("dark_tv") === "1") return TV.status(); if (code) start(code).catch(() => $("#pair").classList.remove("hidden")); else $("#pair").classList.remove("hidden"); })();
