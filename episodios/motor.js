// Motor do episódio: desenha qualquer episódio (roteiro + tempos das falas) quadro a quadro.
// Usa as funções de desenho de desenho.js (dark(), bolha(), titulo(), ceu()...).
let EP = null;
const CORES_GALERA = ["#f59e0b", "#34d399", "#60a5fa", "#f472b6", "#a3e635", "#fb7185", "#38bdf8", "#facc15"];
const corDe = nome => EP.cores?.[nome] || CORES_GALERA[[...nome].reduce((a, ch) => a + ch.charCodeAt(0), 0) % CORES_GALERA.length];

// ---------- personagens da galera (bolinha com cara) ----------
function pessoa(x, y, r, cor, t, o = {}) {
  const emo = o.emo || "neutro", boca = o.boca || 0;
  g.save(); g.translate(x, y + (o.pulo || 0));
  if (o.fala) { g.strokeStyle = "#43e97b"; g.lineWidth = 10; g.globalAlpha = .55 + .45 * Math.sin(t * 14); g.beginPath(); g.arc(0, 0, r + 14, 0, 7); g.stroke(); g.globalAlpha = 1; }
  const sq = o.fala ? boca * .06 : 0; g.scale(1 + sq, 1 - sq);
  g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 30;
  g.fillStyle = cor; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.shadowBlur = 0;
  g.fillStyle = "rgba(255,255,255,.28)"; g.beginPath(); g.ellipse(-r * .42, -r * .55, r * .22, r * .11, -.6, 0, 7); g.fill();
  g.fillStyle = "rgba(0,0,0,.12)"; g.beginPath(); g.arc(0, 0, r, .2, Math.PI - .2); g.arc(0, -r * .25, r * 1.05, Math.PI - .35, .35, true); g.fill();
  const [lx] = o.look || [0, 0];
  // olhos
  for (const sd of [-1, 1]) {
    const ex = sd * r * .3, ey = -r * .12;
    if (emo === "feliz" || emo === "rindo") { g.strokeStyle = "#1a1325"; g.lineWidth = r * .08; g.lineCap = "round"; g.beginPath(); g.arc(ex, ey + r * .05, r * .12, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); continue; }
    g.fillStyle = "#fff"; g.beginPath(); g.arc(ex, ey, r * .15, 0, 7); g.fill();
    g.fillStyle = "#1a1325"; g.beginPath(); g.arc(ex + lx * r * .05, ey + r * .01, emo === "susto" ? r * .05 : r * .08, 0, 7); g.fill();
    if (emo === "bravo") { g.strokeStyle = "#1a1325"; g.lineWidth = r * .07; g.beginPath(); g.moveTo(ex - sd * r * .17, ey - r * .25); g.lineTo(ex + sd * r * .12, ey - r * .14); g.stroke(); }
    if (emo === "triste") { g.strokeStyle = "#1a1325"; g.lineWidth = r * .06; g.beginPath(); g.moveTo(ex - sd * r * .15, ey - r * .16); g.lineTo(ex + sd * r * .1, ey - r * .26); g.stroke(); }
  }
  g.fillStyle = "rgba(255,255,255,.35)"; for (const sd of [-1, 1]) { g.beginPath(); g.ellipse(sd * r * .5, r * .18, r * .11, r * .06, 0, 0, 7); g.fill(); }
  // boca
  g.lineCap = "round";
  if (boca > .05 || emo === "rindo") { const b = Math.max(boca, emo === "rindo" ? .7 : 0); g.fillStyle = "#2a0d1f"; g.beginPath(); g.ellipse(0, r * .3, r * .2, r * .07 + r * .16 * b, 0, 0, 7); g.fill(); }
  else if (emo === "triste" || emo === "bravo") { g.strokeStyle = "#1a1325"; g.lineWidth = r * .07; g.beginPath(); g.arc(0, r * .48, r * .2, Math.PI * 1.2, Math.PI * 1.8); g.stroke(); }
  else if (emo === "susto") { g.fillStyle = "#2a0d1f"; g.beginPath(); g.arc(0, r * .32, r * .09, 0, 7); g.fill(); }
  else { g.strokeStyle = "#1a1325"; g.lineWidth = r * .07; g.beginPath(); g.arc(0, r * .16, r * .22, .3, Math.PI - .3); g.stroke(); }
  if (o.nome) { g.scale(1 / (1 + sq), 1 / (1 - sq)); g.font = `800 ${Math.round(r * .38)}px ${F2}`; g.textAlign = "center"; const w = g.measureText(o.nome).width + 34; g.fillStyle = "rgba(10,7,18,.75)"; rr(-w / 2, r + 16, w, r * .5, r * .25); g.fill(); g.fillStyle = "#fff"; g.fillText(o.nome, 0, r + 16 + r * .37); }
  g.restore();
}

// ---------- balão de fala ----------
function balao(txt, quem, cor, sx, sy, p, bravo) {
  if (p <= 0) return;
  const k = eob(cl(p)), ls = quebra(txt, 820, `700 48px ${F2}`), h = 100 + ls.length * 58, w = 920, x = (W - w) / 2, y = 330;
  g.save(); g.globalAlpha = cl(p * 3); g.translate(W / 2, y + h); g.scale(k, k); g.translate(-W / 2, -(y + h));
  g.fillStyle = bravo ? "#fff1f2" : "#ffffff"; g.strokeStyle = bravo ? "#e11d48" : "#1a1325"; g.lineWidth = 8;
  rr(x, y, w, h, 46); g.fill(); g.stroke();
  // rabinho apontando pra quem fala
  const tx = cl(sx, x + 120, x + w - 120);
  g.beginPath(); g.moveTo(tx - 34, y + h - 4); g.lineTo(L(tx, sx, .35), L(y + h, sy, .32)); g.lineTo(tx + 34, y + h - 4); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(tx - 34, y + h); g.lineTo(L(tx, sx, .35), L(y + h, sy, .32)); g.lineTo(tx + 34, y + h); g.stroke();
  g.fillStyle = bravo ? "#ffffff" : "#ffffff"; g.fillRect(tx - 30, y + h - 10, 60, 8);
  g.fillStyle = cor; g.font = `900 34px ${F2}`; g.fillText(quem.toUpperCase(), x + 50, y + 56);
  g.fillStyle = "#1a1325"; g.font = `700 48px ${F2}`; ls.forEach((l, i) => g.fillText(l, x + 50, y + 116 + i * 58));
  g.restore();
}
function etiqueta(txt, p) { if (p <= 0 || !txt) return; g.save(); g.globalAlpha = cl(p * 3); g.font = `800 40px ${F2}`; const w = g.measureText(txt).width + 70; g.fillStyle = "rgba(10,7,18,.72)"; rr(W / 2 - w / 2, 150, w, 78, 39); g.fill(); g.fillStyle = "#c4b5fd"; g.textAlign = "center"; g.fillText(txt, W / 2, 203); g.restore(); }

// ---------- cenários ----------
function predios(t) {
  ceu(t, "#1c1240", "#0a0816");
  g.save(); g.shadowColor = "#fde68a"; g.shadowBlur = 50; g.fillStyle = "#fef3c7"; g.beginPath(); g.arc(200, 330, 70, 0, 7); g.fill(); g.restore();
  for (let i = 0; i < 12; i++) {
    const w = 90 + R(i) * 70, x = i * 95 - 30, h = 380 + R(i + 9) * 520, y = 1500 - h;
    g.fillStyle = i % 2 ? "#1d1838" : "#251e47"; g.fillRect(x, y, w, h + 500);
    for (let a = y + 30; a < 1480; a += 55) for (let b = x + 18; b < x + w - 20; b += 34) if (R(a * 3 + b) > .55) { g.fillStyle = R(a + b) > .5 ? "#fde68a" : "#a78bfa"; g.globalAlpha = .55 + .45 * Math.sin(t * .8 + a + b); g.fillRect(b, a, 16, 24); g.globalAlpha = 1; }
  }
  g.fillStyle = "#130f25"; g.fillRect(0, 1500, W, H);
}
function floresta(t) {
  ceu(t, "#0f2a2a", "#06100f");
  for (let c = 0; c < 3; c++) for (let i = 0; i < 9; i++) {
    const x = i * 140 + (c * 47) % 140 - 40, base = 1250 + c * 130, h = 520 - c * 90 + R(i + c * 13) * 200;
    g.fillStyle = ["#123b35", "#0f3029", "#0a221d"][c];
    for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(x, base - h + k * h * .28); g.lineTo(x - 110 + k * 8, base - h * .45 + k * h * .3); g.lineTo(x + 110 - k * 8, base - h * .45 + k * h * .3); g.fill(); }
    g.fillStyle = "#2b1d12"; g.fillRect(x - 12, base - 80, 24, 120);
  }
  for (let i = 0; i < 25; i++) { const x = (R(i) * W + Math.sin(t + i) * 30), y = 500 + R(i + 3) * 900; g.globalAlpha = (Math.sin(t * 3 + i) + 1) / 2; g.fillStyle = "#d9f99d"; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); } g.globalAlpha = 1;
  g.fillStyle = "#0b1f16"; g.fillRect(0, 1480, W, H);
}
function praia(t) {
  const gr = g.createLinearGradient(0, 0, 0, 1100); gr.addColorStop(0, "#f97316"); gr.addColorStop(.6, "#fb7185"); gr.addColorStop(1, "#7c3aed"); g.fillStyle = gr; g.fillRect(0, 0, W, 1100);
  g.fillStyle = "#fde047"; g.beginPath(); g.arc(W / 2, 900, 200, Math.PI, 0); g.fill();
  const mar = g.createLinearGradient(0, 900, 0, 1450); mar.addColorStop(0, "#1e3a8a"); mar.addColorStop(1, "#0ea5e9"); g.fillStyle = mar; g.fillRect(0, 900, W, 560);
  g.strokeStyle = "rgba(255,255,255,.5)"; g.lineWidth = 5; for (let k = 0; k < 6; k++) { g.beginPath(); for (let x = 0; x <= W; x += 20) g.lineTo(x, 960 + k * 80 + Math.sin(x / 60 + t * 2 + k) * 10); g.stroke(); }
  g.fillStyle = "#fcd34d"; g.beginPath(); g.moveTo(0, 1460); for (let x = 0; x <= W; x += 40) g.lineTo(x, 1440 + Math.sin(x / 130) * 20); g.lineTo(W, H); g.lineTo(0, H); g.fill();
}
function espaco(t) {
  g.fillStyle = "#04020c"; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 160; i++) { g.globalAlpha = .3 + .7 * Math.abs(Math.sin(t + i)); g.fillStyle = "#fff"; g.beginPath(); g.arc(R(i) * W, R(i + 5) * H, R(i + 2) * 2.6 + .5, 0, 7); g.fill(); } g.globalAlpha = 1;
  g.save(); g.shadowColor = "#f472b6"; g.shadowBlur = 60; g.fillStyle = "#db2777"; g.beginPath(); g.arc(850, 420, 130, 0, 7); g.fill(); g.restore();
  g.strokeStyle = "#fbcfe8"; g.lineWidth = 10; g.beginPath(); g.ellipse(850, 420, 220, 50, -.3, 0, 7); g.stroke();
  g.fillStyle = "#64748b"; g.beginPath(); g.arc(W / 2, 2350, 1050, 0, 7); g.fill(); g.fillStyle = "#475569"; for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(80 + R(i) * 920, 1420 + R(i + 4) * 400, 30 + R(i + 8) * 60, 0, 7); g.fill(); }
}
function escola(t) {
  g.fillStyle = "#f5e6c8"; g.fillRect(0, 0, W, H); g.fillStyle = "#e7d3ab"; for (let x = 0; x < W; x += 120) g.fillRect(x, 0, 6, 1300);
  g.fillStyle = "#7c4a1e"; g.fillRect(80, 760, W - 160, 470); g.fillStyle = "#1f4d3a"; g.fillRect(105, 785, W - 210, 420);
  g.fillStyle = "rgba(255,255,255,.75)"; g.font = `700 54px ${F2}`; g.fillText("aula do Dark", 160, 880); g.fillText("2 + 2 = DARK", 160, 970);
  g.fillStyle = "#b45309"; g.fillRect(0, 1300, W, H);
}
function chuva(t) {
  ceu(t, "#1e293b", "#0f172a"); g.fillStyle = "#334155"; for (let i = 0; i < 6; i++) { g.beginPath(); g.ellipse(100 + i * 190, 260 + Math.sin(i) * 30, 180, 90, 0, 0, 7); g.fill(); }
  g.strokeStyle = "rgba(186,230,253,.55)"; g.lineWidth = 4; for (let i = 0; i < 140; i++) { const x = (R(i) * W + t * 240) % W, y = (R(i + 7) * H + t * 1600) % H; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 14, y + 46); g.stroke(); }
  if (Math.sin(t * 1.3) > .985) { g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(0, 0, W, H); }
  g.fillStyle = "#0b1220"; g.fillRect(0, 1480, W, H);
}
function festa(t) {
  ceu(t, "#1b0f38", "#0a0618");
  for (let i = 0; i < 5; i++) { const q = Math.sin(t * 1.7 + i * 1.3) * .5; g.save(); g.translate(150 + i * 195, 0); g.rotate(q); const gr = g.createLinearGradient(0, 0, 0, 1500); const cs = ["#8b5cf6", "#22d3ee", "#f472b6", "#a3e635", "#f59e0b"][i]; gr.addColorStop(0, cs + "88"); gr.addColorStop(1, cs + "00"); g.fillStyle = gr; g.beginPath(); g.moveTo(-20, 0); g.lineTo(20, 0); g.lineTo(220, 1500); g.lineTo(-220, 1500); g.fill(); g.restore(); }
  chaoRoxo(1380);
}
function lua(a = 1) { g.save(); g.globalAlpha = a; g.shadowColor = "#c4b5fd"; g.shadowBlur = 80; g.fillStyle = "#efe9ff"; g.beginPath(); g.arc(820, 330, 120, 0, 7); g.fill(); g.restore(); }
const LUGARES = { cidade: predios, floresta, praia, espaco, escola, chuva, festa };
const NOME_LUGAR = { cidade: "na cidade", floresta: "na floresta", praia: "na praia", espaco: "no espaço", escola: "na escola", chuva: "debaixo de chuva", festa: "na festa" };

// ---------- tempo ----------
function cenaEm(t) { for (const c of EP.cenas) if (t >= c.t0 && t < c.t1) return c; return EP.cenas[EP.cenas.length - 1]; }
function falaEm(c, t) { for (const f of c.falas) if (t >= f.t0 && t < f.t1 + .25) return f; return null; }
function bocaDe(f, t) { if (!f || t < f.t0 || t > f.t1) return 0; const v = f.env?.[Math.floor((t - f.t0) * 30)] || 0; return v; }
function ultimaEmo(c, t, quem) { let e = "neutro"; for (const f of c.falas) if (f.t0 <= t && f.quem === quem) e = f.emocao || "neutro"; return e; }
function darkOpts(emo) {
  return emo === "bravo" ? { mood: "neutro", angry: true, glow: 1.5 } : emo === "piscando" ? { mood: "neutro", wink: true } : { mood: ["feliz", "rindo", "susto", "triste"].includes(emo) ? emo : "neutro" };
}

// ---------- quadro ----------
function cena(t) {
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
  const c = cenaEm(t), u = t - c.t0, f = falaEm(c, t), boca = bocaDe(f, t);
  const falaDark = f && f.quem === "Dark" && t <= f.t1 + .1;
  const emoDark = falaDark ? f.emocao : (f && t - f.t0 < 1.2 ? ({ rindo: "feliz", bravo: "susto", triste: "triste" }[f.emocao] || ultimaEmo(c, t, "Dark")) : ultimaEmo(c, t, "Dark"));
  const bravo = emoDark === "bravo" && (c.tipo === "treta" || falaDark);
  let shake = 0;
  const elenco = c.elenco || [];
  // posições
  const POS = [[[790, 1390, 115]], [[175, 1430, 100], [905, 1430, 100]], [[160, 1420, 90], [920, 1420, 90], [540, 1760, 80]], [[150, 1420, 85], [930, 1420, 85], [330, 1765, 78], [750, 1765, 78]]][Math.max(0, Math.min(4, elenco.length) - 1)] || [];
  const darkX = elenco.length === 1 ? 330 : W / 2, darkY = c.tipo === "chat" ? 1530 : 1300;
  const posDe = n => { const i = elenco.indexOf(n); return i >= 0 && POS[i] ? POS[i] : null; };
  const quemFalaPos = f ? (f.quem === "Dark" ? [darkX, darkY - 150] : (posDe(f.quem) || [W / 2, 1400]).slice(0, 2)) : null;

  // ===== fundo por tipo =====
  if (c.tipo === "abertura" || c.tipo === "fim") { ceu(t); teiaFundo(W / 2, c.tipo === "fim" ? 600 : -60, 950, .15, Math.sin(t * .4) * .03); }
  else if (c.tipo === "chat") { ceu(t, "#141028", "#0a0814"); }
  else if (c.tipo === "call") festa(t);
  else if (c.tipo === "coins") { ceu(t, "#170f2e", "#09060f"); teiaFundo(W / 2, 820, 760, .12, 0); }
  else if (c.tipo === "treta") { ceu(t, bravo ? "#3a0b1e" : "#141028", bravo ? "#12040a" : "#0a0814"); if (bravo) for (let i = 0; i < 14; i++) { const q = i / 14 * Math.PI * 2 + t; g.fillStyle = "rgba(255,40,80,.08)"; g.beginPath(); g.moveTo(darkX, darkY); g.lineTo(darkX + Math.cos(q) * 2200, darkY + Math.sin(q) * 2200); g.lineTo(darkX + Math.cos(q + .2) * 2200, darkY + Math.sin(q + .2) * 2200); g.fill(); } }
  else if (c.tipo === "noite") { ceu(t, "#120a26", "#05030a"); lua(); teiaFundo(W / 2, 560, 1000, .2, Math.sin(t * .5) * .02); }
  else (LUGARES[c.lugar] || predios)(t);
  if (c.tipo === "coins") for (let i = 0; i < 22; i++) { const per = 2.6 + R(i) * 1.5, ph = (u / per + R(i + 30)) % 1; moeda(60 + R(i + 5) * (W - 120), -80 + ph * 1900, 36, t * 6 + i, Math.sin(ph * Math.PI)); }
  if (c.tipo === "call" || c.lugar === "festa") for (let i = 0; i < 8; i++) { const tt = (u * .5 + i / 8) % 1; nota(W / 2 + Math.sin(i * 2.3 + tt * 5) * 420, 1200 - tt * 800, 1 + R(i) * .4, ["#c4b5fd", "#22d3ee", "#f472b6"][i % 3], Math.sin(tt * Math.PI) * .8); }

  // ===== abertura =====
  if (c.tipo === "abertura") {
    const d = eob(S(u, .1, 1.3)), y = L(-250, 1060, d); fio(W / 2, 0, y - 150);
    dark(W / 2, y, 1.25, { ...darkOpts(falaDark ? f.emocao : "feliz"), boca: falaDark ? .35 + .65 * boca : 0, blink: u < 1.4 ? 1 : pisca(t), legs: t * 3, legAmp: .6, tilt: Math.sin(t * 2.2) * .05, wave: S(u, 1.6, 1.9), waveT: t * 14, look: [0, .2] });
    titulo("DARK", W / 2, 290, 190, S(u, .5, .9), "#fff", "#7c3aed", -.05); titulo("WEAVER", W / 2, 460, 150, S(u, .7, 1.1), "#c4b5fd", "#22d3ee", .03);
    titulo(`EPISÓDIO ${EP.numero}`, W / 2, 1440, 80, S(u, 1.1, 1.4), "#fff", "#f472b6", 0);
    const ls = quebra(EP.titulo, 900, `64px ${F1}`); ls.slice(0, 2).forEach((l, i) => titulo(l, W / 2, 1560 + i * 90, 64, S(u, 1.3, 1.6), "#ffe066", "#7c3aed", 0));
  }
  // ===== final =====
  else if (c.tipo === "fim") {
    const y = L(1500, 1050, eob(S(u, 0, .8))); sombra(W / 2, y + 250, 220);
    dark(W / 2, y, 1.25, { ...darkOpts(falaDark ? f.emocao : "feliz"), boca: falaDark ? .35 + .65 * boca : 0, blink: pisca(t, 2.2), legs: t * 3, legAmp: .6, wave: S(u, .6, .9) - S(u, 2.6, 2.9), waveT: t * 14 });
    titulo("AMANHÃ", W / 2, 300, 170, S(u, .3, .7), "#fff", "#7c3aed", -.04); titulo("TEM MAIS", W / 2, 470, 150, S(u, .5, .9), "#c4b5fd", "#22d3ee", .03);
    titulo("episódio novo todo dia às 19h", W / 2, 1520, 52, S(u, 1, 1.3), "#fff", "#f472b6", 0);
    brilhos(W / 2, 400, t, 8, 460, "#c4b5fd");
    const fo = S(t, EP.total - .7, EP.total); if (fo > 0) { g.fillStyle = `rgba(0,0,0,${fo})`; g.fillRect(0, 0, W, H); }
  }
  // ===== chat =====
  else if (c.tipo === "chat") {
    g.fillStyle = "rgba(255,255,255,.05)"; rr(60, 150, W - 120, 100, 24); g.fill(); g.fillStyle = "#9b9bb0"; g.font = `800 44px ${F2}`; g.fillText(`#  ${c.canal || "geral"}`, 110, 217);
    const vis = c.falas.filter(x => t >= x.t0 - .05);
    // empilha de baixo pra cima a partir das últimas mensagens
    let y = 1180; const blocos = [];
    for (let i = vis.length - 1; i >= 0; i--) { const x = vis[i]; const ls = quebra(x.texto, 760 - 170, `600 40px ${F2}`); const h = 96 + ls.length * 50; y -= h + 26; if (y < 280) break; blocos.unshift([x, y]); }
    for (const [x, yy] of blocos) { const ehDark = x.quem === "Dark"; bolha(70, yy, x.quem, ehDark ? "#c4b5fd" : corDe(x.quem), x.texto, S(t, x.t0 - .05, x.t0 + .25), ehDark ? { tag: 1, avatar: AV_DARK, bg: x.emocao === "bravo" ? "rgba(150,20,60,.95)" : "rgba(76,51,140,.95)", w: 880 } : { w: 880 }); }
    if (f && f.quem !== "Dark" && t < f.t0) { }
    const prox = c.falas.find(x => x.quem === "Dark" && x.t0 > t && x.t0 - t < .9); if (prox) digitando(70, 1210, t, 1);
    dark(800, darkY, .9, { ...darkOpts(emoDark), boca: falaDark ? .35 + .65 * boca : 0, blink: falaDark ? 0 : pisca(t, 2.7, .5), legs: t * 4, legAmp: .5, tilt: -.08, look: falaDark ? [0, 0] : [-.8, -.6], squash: falaDark ? boca * .3 : 0 });
    if (bravo) shake = 5;
  }
  // ===== cenas com personagens =====
  else {
    const noite = c.tipo === "noite";
    if (c.lugar === "espaco" || c.lugar === "praia" || c.lugar === "escola") { }
    etiqueta(c.tipo === "call" ? `CALL: ${(c.canal || "resenha").toUpperCase()}` : c.tipo === "coins" ? "LOJA DE DARKCOINS" : c.tipo === "treta" ? "#geral" : noite ? "de madrugada" : NOME_LUGAR[c.lugar] || "", S(u, .1, .4));
    sombra(darkX, darkY + 190, 170);
    const dancando = c.tipo === "call" || c.lugar === "festa", pulo = dancando ? Math.abs(Math.sin(u * Math.PI / BEAT)) * 35 : 0;
    const tre = bravo ? Math.sin(t * 70) * 7 : 0;
    const look = quemFalaPos && f.quem !== "Dark" ? [cl((quemFalaPos[0] - darkX) / 400, -1, 1), cl((quemFalaPos[1] - darkY) / 600, -1, 1)] : [0, 0];
    dark(darkX + tre, darkY - pulo, 1.05, { ...darkOpts(emoDark), headphones: c.tipo === "call" ? eob(S(u, .2, .7)) : 0, boca: falaDark ? .35 + .65 * boca : 0, blink: falaDark ? 0 : pisca(t), legs: u * (dancando ? Math.PI * 4 : 3), legAmp: dancando ? 2 : .5, look, squash: falaDark ? boca * .35 : (dancando ? (((u % BEAT) / BEAT) < .2 ? .4 : 0) : 0), tilt: dancando ? Math.sin(u * Math.PI / BEAT / 2) * .12 : 0 });
    if (bravo) { for (let i = 0; i < 3; i++) { const tt = (t * 1.4 + i / 3) % 1; g.globalAlpha = 1 - tt; g.fillStyle = "#ddd"; for (const sd of [-1, 1]) { g.beginPath(); g.arc(darkX + sd * (180 + tt * 40), darkY - 130 - tt * 170, 24 + tt * 28, 0, 7); g.fill(); } } g.globalAlpha = 1; shake = falaDark ? 6 : 0; }
    elenco.forEach((n, i) => { const p = POS[i]; if (!p) return; const ap = eob(S(u, .15 + i * .12, .55 + i * .12)); if (ap <= 0) return; const fal = f && f.quem === n && t <= f.t1; g.save(); g.translate(p[0], p[1]); g.scale(ap, ap); pessoa(0, 0, p[2], corDe(n), t, { nome: n, fala: fal, boca: fal ? bocaDe(f, t) : 0, emo: ultimaEmo(c, t, n), look: [darkX > p[0] ? .8 : -.8, 0], pulo: dancando ? -Math.abs(Math.sin(u * Math.PI / BEAT + i)) * 20 : 0 }); g.restore(); });
    if (f && quemFalaPos) balao(f.texto, f.quem === "Dark" ? "Dark" : f.quem, f.quem === "Dark" ? "#7c3aed" : corDe(f.quem), quemFalaPos[0], quemFalaPos[1] - (f.quem === "Dark" ? 0 : 120), S(t, f.t0 - .08, f.t0 + .2) - S(t, f.t1 + .15, f.t1 + .28), f.emocao === "bravo");
  }
  for (const k of EP.cenas.slice(1)) transicao(t, k.t0);
  const vg = g.createRadialGradient(W / 2, H / 2, H * .35, W / 2, H / 2, H * .75); vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.4)"); g.fillStyle = vg; g.fillRect(0, 0, W, H);
  return shake;
}
window.carregar = ep => { EP = ep; return true; };
window.frame = t => { const s = cena(t); if (s) { const img = g.getImageData(0, 0, W, H); g.putImageData(img, Math.round(Math.sin(t * 90) * s), Math.round(Math.cos(t * 77) * s)); } return c.toDataURL("image/jpeg", .9); };
window.PRONTO = true;
