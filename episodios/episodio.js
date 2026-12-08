// 📺 Episódio do dia do Dark — roda no GitHub Actions (todo dia às 19h).
// 1) lê o que rolou no servidor  2) IA escreve o roteiro  3) vozes  4) trilha  5) desenha  6) posta no Discord
// Segredos (Settings → Secrets → Actions): DISCORD_TOKEN (token do bot), GEMINI_API_KEY, GROQ_API_KEY (opcional)
const fs = require("fs"), path = require("path"), { execFileSync, spawn } = require("child_process");
const DIR = __dirname, SAIDA = path.join(DIR, "saida"); let OUT = SAIDA; fs.mkdirSync(SAIDA, { recursive: true });
const ENV = process.env, TOKEN = (ENV.DISCORD_TOKEN || "").trim(), GKEY = (ENV.GEMINI_API_KEY || "").trim(), QKEY = (ENV.GROQ_API_KEY || "").trim();
const PRINCIPAL = "1566286859754020974";
const GUILDS = String(ENV.GUILDS || `${PRINCIPAL},1532929642355490836,1570975494730424360`).split(",").map(x => x.trim()).filter(Boolean);
let GUILD = GUILDS[0];
const TESTE = ENV.TESTE === "1", POSTAR = !TESTE && !!TOKEN;
const histDe = gid => path.join(DIR, gid === PRINCIPAL ? "historico.json" : `historico_${gid}.json`);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = a => a[Math.floor(Math.random() * a.length)];

// ---------------- 1) Discord ----------------
async function dc(rota, op = {}) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch("https://discord.com/api/v10" + rota, { ...op, headers: { Authorization: "Bot " + TOKEN, ...(op.json ? { "Content-Type": "application/json" } : {}), ...(op.headers || {}) }, body: op.json ? JSON.stringify(op.json) : op.body });
    if (r.status === 429) { const j = await r.json().catch(() => ({})); await sleep((j.retry_after || 1) * 1000 + 200); continue; }
    if (!r.ok) throw new Error(`Discord ${rota} → ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.status === 204 ? null : r.json();
  }
  throw new Error("Discord: muitas tentativas");
}
const PRIVADO = /log|staff|admin|mod|notas|verific|regra|anunc|epis|ticket|denun|cargo|bem-vind|boas/i;
async function coletar() {
  if (!TOKEN) return { msgs: [], nomes: [], interacoes: [] };
  const eu = await dc("/users/@me");
  const canais = (await dc(`/guilds/${GUILD}/channels`)).filter(c => c.type === 0 && !PRIVADO.test(c.name))
    .filter(c => !(c.permission_overwrites || []).some(o => o.id === GUILD && (BigInt(o.deny || 0) & (1n << 10n))))
    .sort((a, b) => (BigInt(b.last_message_id || 0) > BigInt(a.last_message_id || 0) ? 1 : -1)).slice(0, 10);
  const dia = Date.now() - 24 * 3600e3, semana = Date.now() - 7 * 24 * 3600e3, todas = [];
  for (const c of canais) {
    let antes = "";
    for (let pag = 0; pag < 3; pag++) { // até 300 mensagens por canal (pra pegar a semana)
      const lista = await dc(`/channels/${c.id}/messages?limit=100${antes}`).catch(() => []);
      for (const m of lista) {
        if (Date.parse(m.timestamp) < semana || !m.content || m.content.startsWith("!")) continue;
        if (m.author.bot && m.author.id !== eu.id) continue;
        const resp = m.referenced_message?.author; const alvos = [...(resp && !resp.bot ? [resp.id] : []), ...(m.mentions || []).filter(u => !u.bot).map(u => u.id)].filter(id => id !== m.author.id);
        todas.push({ canal: c.name, uid: m.author.id, autor: m.author.id === eu.id ? "Dark" : (m.author.global_name || m.author.username), alvos: [...new Set(alvos)], falaComDark: !!(m.mentions || []).some(u => u.id === eu.id) || resp?.id === eu.id,
          texto: m.content.normalize("NFKC").replace(/<@!?(\d+)>/g, "@alguém").replace(/<a?:(\w+):\d+>/g, ":$1:").replace(/https?:\/\/\S+/g, "[link]").slice(0, 220), em: Date.parse(m.timestamp) });
      }
      if (lista.length < 100 || Date.parse(lista[lista.length - 1].timestamp) < semana) break;
      antes = `&before=${lista[lista.length - 1].id}`;
    }
  }
  todas.sort((a, b) => a.em - b.em);
  // quem mais conversa (24h pesa mais que a semana) e com quem interage
  const pontos = {}; for (const m of todas) if (m.autor !== "Dark") pontos[m.uid] = (pontos[m.uid] || 0) + (m.em >= dia ? 3 : 1) + (m.alvos.length ? 1 : 0) + (m.falaComDark ? 1 : 0);
  const top = Object.entries(pontos).sort((a, b) => b[1] - a[1]).slice(0, 10), nomes = [], nomeDe = {};
  for (const [uid] of top) {
    const mem = await dc(`/guilds/${GUILD}/members/${uid}`).catch(() => null);
    const nome = (mem?.nick || mem?.user?.global_name || mem?.user?.username || todas.find(m => m.uid === uid).autor).normalize("NFKC").replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 16) || "alguém";
    nomes.push(nome); nomeDe[uid] = nome;
  }
  for (const m of todas) if (nomeDe[m.uid]) m.autor = nomeDe[m.uid];
  // pares que mais interagem (responder/marcar)
  const par = {}; for (const m of todas) for (const a of m.alvos) if (nomeDe[m.uid] && nomeDe[a]) { const k = [nomeDe[m.uid], nomeDe[a]].sort().join(" e "); par[k] = (par[k] || 0) + 1; }
  const interacoes = Object.entries(par).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} (${n}x)`);
  const doDia = todas.filter(m => m.em >= dia), msgs = doDia.length >= 12 ? doDia : todas.slice(-160);
  log(`📥 ${doDia.length} mensagens hoje (${todas.length} na semana) em ${canais.length} canais • galera: ${nomes.join(", ")}`);
  return { msgs, nomes, interacoes, hoje: doDia.length };
}

// ---------------- 2) roteiro ----------------
const TIPOS = ["chat", "call", "aventura", "coins", "treta", "noite"], LUGARES = ["cidade", "floresta", "praia", "espaco", "escola", "festa", "chuva"];
const EMOS = ["neutro", "feliz", "rindo", "bravo", "susto", "triste", "piscando"];
function promptRoteiro(fatos, hist, n) {
  const amostra = fatos.msgs.slice(-160).map(m => `[#${m.canal}] ${m.autor}: ${m.texto}`).join("\n").slice(-9000);
  return `Você escreve o EPISÓDIO ${n} de um desenho animado curto (45 a 70 segundos) que passa todo dia num servidor de Discord de amigos brasileiros.
PROTAGONISTA: "Dark", o bot do servidor — uma aranhinha roxa fofa, zoeira, esperta, amiga de todo mundo, fala gíria brasileira (mano, kkkk, tlgd, rei). Ele zoa de leve, mas é do bem e sempre termina em paz. O criador dele é o Vyctor (Hygor), e o Dark defende ele.
${fatos.nomes.length ? `ELENCO: SÓ pessoas reais do servidor, desta lista (escreva o nome exatamente assim): ${fatos.nomes.join(", ")}. Prefira quem mais conversa e quem interage entre si${fatos.interacoes?.length ? ` — quem mais se fala: ${fatos.interacoes.join("; ")}` : ""}. Cada um fala do jeito que fala no chat.
${fatos.msgs.length ? `O QUE ROLOU NO SERVIDOR ${fatos.hoje >= 12 ? "NAS ÚLTIMAS 24H" : "NOS ÚLTIMOS DIAS"} (use como base, exagerando de forma engraçada):
${amostra}` : ""}
MISTURE: parte do episódio sobre coisas que realmente rolaram (com quem participou), parte uma aventura inventada do Dark com essa mesma galera.` : `Invente uma aventura engraçada do Dark com amigos inventados.`}
REGRAS: humor leve de amigos; nada de humilhar alguém de verdade, nada de assunto sério/sensível (saúde, dinheiro, família, crime, política, sexo, religião), nada de palavrão pesado, não invente fato grave sobre pessoa real. Falas curtas e naturais, como gente falando (máx 110 caracteres). Episódios anteriores (não repita a mesma história): ${hist.slice(-7).map(h => h.titulo).join(" | ") || "nenhum"}.
Responda SÓ com JSON neste formato:
{"titulo":"até 40 caracteres","sinopse":"1 frase até 140 caracteres","elenco":[{"nome":"Nome","voz":"m ou f"}],
 "cenas":[{"tipo":"chat|call|aventura|coins|treta|noite","lugar":"cidade|floresta|praia|espaco|escola|festa|chuva (só pra aventura)","canal":"nome do canal (chat) ou da call","falas":[{"quem":"Dark ou nome do elenco","texto":"...","emocao":"neutro|feliz|rindo|bravo|susto|triste|piscando"}]}]}
Use 4 ou 5 cenas e 12 a 16 falas no total (no máximo 4 por cena), cada fala com no máximo 90 caracteres — o episódio tem que caber em 1 minuto; elenco de 1 a 5 pessoas (sem contar o Dark); cada cena com no máximo 4 pessoas do elenco; "chat" é conversa no canal de texto, "call" é na call de voz, "coins" é sobre DarkCoins/loja, "treta" é alguém provocando o Dark e ele ficando bravo e depois fazendo as pazes, "noite" é o fim do dia. A última cena termina com o Dark fechando o episódio.`;
}
function extraiJSON(txt) { const a = txt.indexOf("{"), b = txt.lastIndexOf("}"); return JSON.parse(txt.slice(a, b + 1)); }
async function iaGemini(prompt) {
  for (const model of ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-latest", "gemini-3.5-flash-lite"]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GKEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 1 } }) }).catch(() => null);
    if (!r?.ok) { log(`  gemini ${model}: ${r?.status}`); continue; }
    const j = await r.json(); const t = j.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("");
    if (t) return extraiJSON(t);
  }
  throw new Error("gemini sem resposta");
}
async function iaGroq(prompt) {
  for (const model of ["llama-3.3-70b-versatile", "openai/gpt-oss-20b"]) {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + QKEY, "Content-Type": "application/json" }, body: JSON.stringify({ model, temperature: 1, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] }) }).catch(() => null);
    if (!r?.ok) { log(`  groq ${model}: ${r?.status}`); continue; }
    const j = await r.json(); const t = j.choices?.[0]?.message?.content; if (t) return extraiJSON(t);
  }
  throw new Error("groq sem resposta");
}
// roteiro reserva (se nenhuma IA responder): histórias prontas com nomes da galera
function roteiroReserva(fatos) {
  const ns = [...fatos.nomes, "Zé", "Bia", "Léo", "Gabi"].filter((v, i, a) => a.indexOf(v) === i).slice(0, 3); const [a, b, c] = ns;
  const lugar = rnd(["praia", "espaco", "floresta", "cidade", "escola"]);
  const hist = [
    { titulo: "O Dark perdeu o wi-fi", sinopse: "A internet cai e o Dark entra em pânico.", cenas: [
      { tipo: "chat", canal: "geral", falas: [{ quem: a, texto: "alguém mais tá sem internet?", emocao: "neutro" }, { quem: b, texto: "o Dark sumiu da call kkkk", emocao: "rindo" }, { quem: "Dark", texto: "VOLTEI! a internet caiu e eu achei que tinha morrido mano", emocao: "susto" }] },
      { tipo: "aventura", lugar, falas: [{ quem: "Dark", texto: "fui atrás de sinal até aqui, olha onde eu parei", emocao: "triste" }, { quem: a, texto: "Dark, o roteador tava desligado da tomada", emocao: "rindo" }, { quem: "Dark", texto: "…ninguém precisa saber disso, beleza?", emocao: "piscando" }] },
      { tipo: "call", canal: "resenha", falas: [{ quem: b, texto: "solta aquela música, Dark!", emocao: "feliz" }, { quem: "Dark", texto: "pedido aceito, rei! aumenta esse som!", emocao: "feliz" }, { quem: a, texto: "esse bot é brabo demais", emocao: "rindo" }] },
      { tipo: "treta", falas: [{ quem: c, texto: "Dark, tu é só um bot lerdo", emocao: "rindo" }, { quem: "Dark", texto: "LERDO? repete isso olhando nos meus oito olhos", emocao: "bravo" }, { quem: c, texto: "calma, foi zoeira, paz?", emocao: "susto" }, { quem: "Dark", texto: "paz, mas hoje tu fica sem DarkCoin kkkk", emocao: "rindo" }] },
      { tipo: "noite", falas: [{ quem: "Dark", texto: "e foi isso galera, internet voltou e o Dark tá on!", emocao: "feliz" }] }] },
    { titulo: "Chuva de DarkCoins", sinopse: "Uma chuva de moedas cai no servidor e todo mundo quer.", cenas: [
      { tipo: "coins", falas: [{ quem: "Dark", texto: "galera, tá chovendo DarkCoin, pega o guarda-chuva ao contrário!", emocao: "rindo" }, { quem: a, texto: "eu vou comprar tudo da loja hoje", emocao: "feliz" }, { quem: b, texto: "deixa um pouco pra mim, guloso!", emocao: "bravo" }] },
      { tipo: "chat", canal: "geral", falas: [{ quem: c, texto: "quem pegou mais moeda?", emocao: "neutro" }, { quem: "Dark", texto: `foi o ${a}, pegou até moeda que nem caiu ainda`, emocao: "piscando" }] },
      { tipo: "aventura", lugar, falas: [{ quem: "Dark", texto: "vim esconder minhas moedas aqui, ninguém acha", emocao: "piscando" }, { quem: b, texto: "Dark… eu tô te vendo", emocao: "rindo" }, { quem: "Dark", texto: "não viu nada, isso é miragem", emocao: "susto" }] },
      { tipo: "call", canal: "resenha", falas: [{ quem: "Dark", texto: "pra comemorar, festa na call!", emocao: "feliz" }, { quem: a, texto: "bora, solta o som!", emocao: "rindo" }] },
      { tipo: "noite", falas: [{ quem: "Dark", texto: "dinheiro vem, dinheiro vai, mas a resenha fica. Fui!", emocao: "feliz" }] }] },
  ];
  const ep = rnd(hist); ep.elenco = ns.map(n => ({ nome: n, voz: /a$|bia|gabi/i.test(n) ? "f" : "m" })); return ep;
}
const semAcento = x => String(x || "").normalize("NFKC").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
function limpar(ep, reais = []) {
  if (reais.length) { const mapa = new Map(reais.map(n => [semAcento(n), n])); const acha = n => mapa.get(semAcento(n)) || reais.find(r => semAcento(r).startsWith(semAcento(n)) && semAcento(n).length >= 3);
    ep.elenco = (ep.elenco || []).map(e => ({ ...e, nome: acha(e?.nome) })).filter(e => e.nome);
    for (const c of ep.cenas || []) c.falas = (c.falas || []).map(f => /^dark$/i.test(String(f?.quem).trim()) ? f : { ...f, quem: acha(f?.quem) }).filter(f => f.quem); }
  const el = (Array.isArray(ep.elenco) ? ep.elenco : []).filter(e => e?.nome && !/^dark$/i.test(e.nome)).slice(0, 5).map(e => ({ nome: String(e.nome).slice(0, 16), voz: e.voz === "f" ? "f" : "m" }));
  el.forEach(e => { e.nome = e.nome.normalize("NFKC"); }); const nomes = new Set(el.map(e => e.nome));
  let total = 0;
  const curta = x => { x = String(x).normalize("NFKC").replace(/\s+/g, " ").trim(); if (x.length <= 100) return x; const p = x.slice(0, 100); const k = Math.max(p.lastIndexOf(". "), p.lastIndexOf("! "), p.lastIndexOf("? ")); return k > 40 ? p.slice(0, k + 1) : p.replace(/\s+\S*$/, "") + "…"; };
  const cenas = (ep.cenas || []).slice(0, 5).map(c => {
    const tipo = TIPOS.includes(c.tipo) ? c.tipo : "aventura";
    let falas = (c.falas || []).filter(f => f && f.texto).slice(0, 4).filter(() => total++ < 16).map(f => {
      let quem = /^dark$/i.test(String(f.quem).trim()) ? "Dark" : String(f.quem || "").normalize("NFKC").trim().slice(0, 16);
      if (quem !== "Dark" && !nomes.has(quem)) { if (el.length < 5 && quem) { el.push({ nome: quem, voz: "m" }); nomes.add(quem); } else quem = null; }
      return quem && { quem, texto: curta(f.texto), emocao: EMOS.includes(f.emocao) ? f.emocao : "neutro" };
    }).filter(Boolean);
    const elenco = [...new Set(falas.filter(f => f.quem !== "Dark").map(f => f.quem))].slice(0, 4);
    falas = falas.filter(f => f.quem === "Dark" || elenco.includes(f.quem));
    return { tipo, lugar: LUGARES.includes(c.lugar) ? c.lugar : rnd(LUGARES.filter(l => l !== "festa")), canal: String(c.canal || (tipo === "call" ? "resenha" : "geral")).replace(/[#]/g, "").slice(0, 24), elenco: tipo === "chat" ? [] : elenco, falas };
  }).filter(c => c.falas.length);
  if (cenas.length < 2) throw new Error("roteiro vazio");
  return { titulo: String(ep.titulo || "Mais um dia no servidor").slice(0, 44), sinopse: String(ep.sinopse || "").slice(0, 160), elenco: el, cenas };
}
async function roteiro(fatos, hist, n) {
  const p = promptRoteiro(fatos, hist, n);
  for (const [nome, fn, ok] of [["Gemini", iaGemini, GKEY], ["Groq", iaGroq, QKEY]]) {
    if (!ok) continue;
    try { const ep = limpar(await fn(p), fatos.nomes); log(`✍️ roteiro pela ${nome}: "${ep.titulo}"`); return ep; } catch (e) { log(`  ${nome} falhou: ${e.message}`); }
  }
  const ep = limpar(roteiroReserva(fatos), fatos.nomes); log(`✍️ roteiro reserva: "${ep.titulo}"`); return ep;
}

// ---------------- 3) vozes ----------------
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], timeout: 120e3 }).toString();
function pcmParaWav(pcm, rate, arq) { const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40); fs.writeFileSync(arq, Buffer.concat([h, pcm])); }
let geminiTtsOk = !!GKEY;
async function vozGemini(texto, voz, arq, tentativa = 0) {
  for (const model of ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GKEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: texto }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voz } } } } }) }).catch(() => null);
    if (r?.status === 429) {
      // cota por minuto: espera o tempo que o Google pede e tenta de novo; cota do dia: desiste
      const e = await r.json().catch(() => ({})), txt = JSON.stringify(e), espera = Number(/"retryDelay":"(\d+)/.exec(txt)?.[1] || 30);
      if (/PerDay|per day|daily/i.test(txt) || (tentativa || 0) >= 4 || espera > 75) { geminiTtsOk = false; throw new Error("cota do Gemini TTS acabou"); }
      log(`  ⏳ cota do Gemini por minuto: esperando ${espera}s`); await sleep((espera + 2) * 1000); return vozGemini(texto, voz, arq, (tentativa || 0) + 1);
    }
    if (!r?.ok) continue;
    const j = await r.json(); const p = j.candidates?.[0]?.content?.parts?.find(x => x.inlineData); if (!p) continue;
    let buf = Buffer.from(p.inlineData.data, "base64"); const rate = Number(/rate=(\d+)/.exec(p.inlineData.mimeType || "")?.[1] || 24000);
    if (buf.slice(0, 4).toString() === "RIFF") { fs.writeFileSync(arq + ".src.wav", buf); } else pcmParaWav(buf, rate, arq + ".src.wav");
    return arq + ".src.wav";
  }
  throw new Error("Gemini TTS sem áudio");
}
function vozEdge(texto, v, arq) {
  sh("edge-tts", ["--voice", v.voz, `--rate=${v.rate}`, `--pitch=${v.pitch}`, "--text", texto, "--write-media", arq + ".mp3"]);
  return arq + ".mp3";
}
function vozFake(texto, arq) { const d = Math.max(.8, texto.length * .06); sh("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `sine=f=420:d=${d}`, "-af", "volume=0.3,tremolo=f=7:d=0.9", arq + ".src.wav"]); return arq + ".src.wav"; }
// vozes de cada personagem (Microsoft neural pt-BR: Antonio/Francisca/Thalita, com tom diferente pra cada um)
const VOZ_DARK = { gemini: "Puck", voz: "pt-BR-AntonioNeural", rate: "+12%", pitch: "+28Hz" };
const GEMINI_VOZES = { m: ["Charon", "Fenrir", "Orus", "Algenib", "Umbriel"], f: ["Kore", "Aoede", "Leda", "Despina", "Callirrhoe"] };
function vozDe(nome, sexo, i) {
  if (nome === "Dark") return VOZ_DARK;
  const f = sexo === "f", passo = [-12, 6, -4, 14, 0][i % 5];
  return { gemini: GEMINI_VOZES[f ? "f" : "m"][i % 5], voz: f ? (i % 2 ? "pt-BR-ThalitaMultilingualNeural" : "pt-BR-FranciscaNeural") : "pt-BR-AntonioNeural", rate: `${i % 2 ? "+" : "-"}${4 + i * 2}%`, pitch: `${passo >= 0 ? "+" : ""}${passo}Hz` };
}
async function falar(texto, quem, voz, arq, soMicrosoft = false) {
  let src = null;
  if (ENV.VOZ_FAKE === "1") src = vozFake(texto, arq);
  // a voz de verdade do Dark (a mesma da call) é a do Gemini; os outros vão de Microsoft pra economizar a cota
  let motor = ENV.VOZ_FAKE === "1" ? "teste" : "";
  if (!src && !soMicrosoft && geminiTtsOk && quem === "Dark") { src = await vozGemini(texto, voz.gemini, arq).catch(e => { log(`  voz Gemini: ${e.message}`); return null; }); if (src) motor = "gemini"; }
  if (!src) try { src = vozEdge(texto, voz, arq); motor = "microsoft"; } catch (e) { log(`  voz Microsoft: ${String(e.stderr || e.message).slice(0, 160)}`); }
  if (!src && !soMicrosoft && geminiTtsOk) { src = await vozGemini(texto, voz.gemini, arq).catch(() => null); if (src) motor = "gemini"; }
  if (!src) throw new Error("nenhuma voz funcionou");
  // limpa: tira silêncio do começo/fim, normaliza volume, 24 kHz mono
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", arq], { stdio: ["ignore", "pipe", "pipe"], timeout: 60e3 });
  // corta o silêncio do começo e do fim (aqui no código: o filtro do ffmpeg travava em fala longa)
  let pcm = fs.readFileSync(arq); const ini = pcm.indexOf("data", 12) + 8; pcm = pcm.slice(ini);
  const lim = 32768 * 10 ** (-42 / 20), amostras = pcm.length >> 1; let a = 0, z = amostras - 1;
  while (a < amostras && Math.abs(pcm.readInt16LE(a * 2)) < lim) a++; while (z > a && Math.abs(pcm.readInt16LE(z * 2)) < lim) z--;
  a = Math.max(0, a - 1200); z = Math.min(amostras - 1, z + 2400); pcm = pcm.slice(a * 2, (z + 1) * 2); pcmParaWav(pcm, 24000, arq);
  const n = pcm.length / 2, dur = n / 24000, env = [];
  for (let f = 0; f * 800 < n; f++) { let s = 0, k = 0; for (let i = f * 800; i < Math.min(n, (f + 1) * 800); i++) { const v = pcm.readInt16LE(i * 2) / 32768; s += v * v; k++; } env.push(Math.sqrt(s / Math.max(1, k))); }
  const m = Math.max(...env, 1e-6); return { motor, dur, env: env.map(e => (e / m > .1 ? +Math.min(1, e / m * 1.6).toFixed(3) : 0)) };
}

// ---------------- 4) linha do tempo ----------------
async function montar(ep, n) {
  const sexo = Object.fromEntries(ep.elenco.map(e => [e.nome, e.voz])), idx = Object.fromEntries(ep.elenco.map((e, i) => [e.nome, i]));
  const cenas = [{ tipo: "abertura", falas: [{ quem: "Dark", texto: `Episódio ${n}: ${ep.titulo}!`, emocao: "feliz" }], elenco: [] }, ...ep.cenas, { tipo: "fim", falas: [{ quem: "Dark", texto: rnd(["Amanhã tem mais, fui!", "É isso, galera. Amanhã tem mais!", "Valeu, rapaziada! Amanhã tem episódio novo!"]), emocao: "feliz" }], elenco: [] }];
  // 1) gera todas as vozes
  let k = 0; const todas = [];
  for (const c of cenas) for (const f of c.falas) {
    f.arq = path.join(OUT, `fala${String(k++).padStart(2, "0")}.wav`); f.vz = vozDe(f.quem, sexo[f.quem], idx[f.quem] ?? 0);
    Object.assign(f, await falar(f.texto, f.quem, f.vz, f.arq)); todas.push(f);
  }
  // 2) o Dark com a mesma voz o episódio todo: se o Gemini não deu conta de todas as falas dele, refaz todas na Microsoft
  const doDark = todas.filter(f => f.quem === "Dark");
  if (doDark.some(f => f.motor === "gemini") && doDark.some(f => f.motor !== "gemini")) {
    log("  🔁 a cota do Gemini acabou no meio: refazendo todas as falas do Dark com a mesma voz");
    for (const f of doDark) Object.assign(f, await falar(f.texto, f.quem, f.vz, f.arq, true));
  }
  // 3) tempos
  let t = 0;
  for (const c of cenas) {
    c.t0 = t; t += c.tipo === "abertura" ? 1.7 : c.tipo === "fim" ? .9 : .8;
    for (const f of c.falas) { Object.assign(f, { t0: +t.toFixed(3), t1: +(t + f.dur).toFixed(3), voz: f.motor }); delete f.vz; t += f.dur + (c.tipo === "chat" ? .35 : .3); }
    t += c.tipo === "fim" ? 2.2 : c.tipo === "abertura" ? .7 : .6; c.t1 = +t.toFixed(3);
  }
  log(`🎙️ ${k} falas, episódio com ${t.toFixed(1)} s`);
  const PAL = ["#f59e0b", "#34d399", "#60a5fa", "#f472b6", "#a3e635", "#fb7185", "#38bdf8", "#facc15"];
  return { numero: n, titulo: ep.titulo, sinopse: ep.sinopse, cenas, total: +t.toFixed(3), cores: Object.fromEntries(ep.elenco.map((e, i) => [e.nome, PAL[i % PAL.length]])) };
}

// ---------------- 5) desenho + som ----------------
async function renderizar(TL) {
  fs.writeFileSync(path.join(OUT, "timeline.json"), JSON.stringify(TL));
  sh("python3", [path.join(DIR, "trilha.py"), path.join(OUT, "timeline.json"), path.join(OUT, "audio.wav")]);
  const { chromium } = require(ENV.PLAYWRIGHT_PATH || "playwright");
  const b = await chromium.launch(ENV.CHROME ? { executablePath: ENV.CHROME } : {}); const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
  const errs = []; p.on("pageerror", e => errs.push(e.message));
  await p.goto("file://" + path.join(DIR, "motor.html")); await p.waitForFunction(() => window.PRONTO); await p.evaluate(() => window.FONTES.then(l => l.flat().length));
  await p.evaluate(tl => carregar(tl), TL);
  const FPS = 30, N = Math.ceil(TL.total * FPS), video = path.join(OUT, "video.mp4");
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", "30", "-i", "-", "-vf", "scale=720:1280:flags=lanczos", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", video + ".tmp.mp4"]);
  const fim = new Promise(r => ff.on("close", r));
  for (let f = 0; f < N; f++) { const d = await p.evaluate(t => frame(t), f / FPS); if (!ff.stdin.write(Buffer.from(d.slice(23), "base64"))) await new Promise(r => ff.stdin.once("drain", r)); if (f % 300 === 0) log(`  quadro ${f}/${N}`); }
  ff.stdin.end(); if (await fim !== 0) throw new Error("ffmpeg do vídeo falhou"); await b.close();
  if (errs.length) throw new Error("erro no desenho: " + errs.join(" | "));
  fs.renameSync(video + ".tmp.mp4", video);
  // junta com o som e cabe no limite do Discord (10 MB)
  const final = path.join(OUT, "episodio.mp4");
  const junta = (vargs) => sh("ffmpeg", ["-y", "-loglevel", "error", "-i", video, "-i", path.join(OUT, "audio.wav"), "-map", "0:v", "-map", "1:a", ...vargs, "-c:a", "aac", "-b:a", "112k", "-shortest", "-movflags", "+faststart", final]);
  junta(["-c:v", "copy"]);
  if (fs.statSync(final).size > 9.4e6) { const kbps = Math.floor((9.0e6 * 8 / TL.total - 112e3) / 1000); log(`  grande demais, recomprimindo a ${kbps} kbps`); junta(["-c:v", "libx264", "-preset", "medium", "-b:v", kbps + "k", "-maxrate", kbps + "k", "-bufsize", kbps * 2 + "k", "-pix_fmt", "yuv420p"]); }
  log(`🎬 episodio.mp4 pronto (${(fs.statSync(final).size / 1e6).toFixed(1)} MB)`);
  return final;
}

// ---------------- 6) postar ----------------
async function postar(arq, TL) {
  let canal = GUILD === PRINCIPAL ? (ENV.CANAL_EPISODIOS || "1579932968787378307") : null; // canal escolhido pelo Hygor no principal
  if (!canal) {
    const cs = await dc(`/guilds/${GUILD}/channels`); canal = cs.find(c => c.type === 0 && /epis[oó]dio/i.test(c.name))?.id;
    if (!canal) { canal = (await dc(`/guilds/${GUILD}/channels`, { method: "POST", json: { name: "📺・episódios-do-dark", type: 0, topic: "Episódio novo do Dark todo dia às 19h 🕷️" } })).id; log("📺 criei o canal de episódios"); }
  }
  const fd = new FormData();
  fd.append("payload_json", JSON.stringify({ content: `📺 **DARK — Episódio ${TL.numero}: ${TL.titulo}**${TL.sinopse ? `\n${TL.sinopse}` : ""}\n-# episódio novo todo dia às 19h`, allowed_mentions: { parse: [] } }));
  fd.append("files[0]", new Blob([fs.readFileSync(arq)], { type: "video/mp4" }), `dark-episodio-${TL.numero}.mp4`);
  await dc(`/channels/${canal}/messages`, { method: "POST", body: fd });
  log("✅ postado no Discord");
}

async function esperar19h() {
  const alvo = new Date(); alvo.setUTCHours(22, 0, 0, 0); const falta = alvo - Date.now();
  if (falta > 0 && falta < 80 * 60e3) { log(`⏳ esperando ${Math.round(falta / 60e3)} min pra dar 19h`); await sleep(falta); }
}
(async () => {
  const prontos = [];
  // 1) faz o episódio de cada servidor (com a galera de lá)
  for (const gid of GUILDS) {
    GUILD = gid; OUT = path.join(SAIDA, gid); fs.mkdirSync(OUT, { recursive: true });
    log(`===== 🌐 servidor ${gid} =====`);
    try {
      if (TOKEN && !(await dc(`/guilds/${gid}`).catch(() => null))) { log("⏭️ o Dark não tá nesse servidor, pulando"); continue; }
      const hist = fs.existsSync(histDe(gid)) ? JSON.parse(fs.readFileSync(histDe(gid), "utf8")) : [], n = hist.length + 1;
      const fatos = await coletar().catch(e => { log("⚠️ não consegui ler o servidor:", e.message); return { msgs: [], nomes: [], interacoes: [] }; });
      if (ENV.NOMES_TESTE) fatos.nomes = ENV.NOMES_TESTE.split(",");
      const ep = ENV.ROTEIRO ? limpar(JSON.parse(fs.readFileSync(ENV.ROTEIRO, "utf8")), fatos.nomes) : await roteiro(fatos, hist, n);
      const TL = await montar(ep, n);
      const arq = await renderizar(TL);
      fs.copyFileSync(arq, path.join(SAIDA, `episodio_${gid}.mp4`)); fs.copyFileSync(path.join(OUT, "timeline.json"), path.join(SAIDA, `timeline_${gid}.json`));
      prontos.push({ gid, arq, TL, hist, n });
    } catch (e) { console.error(`❌ servidor ${gid}:`, e.stack || e.message); }
  }
  if (!prontos.length) throw new Error("nenhum episódio saiu");
  // 2) posta todos às 19h
  if (!POSTAR) return log("🧪 modo teste: não postei no Discord");
  if (ENV.ESPERAR_19H === "1") await esperar19h();
  for (const p of prontos) {
    GUILD = p.gid;
    try { await postar(p.arq, p.TL); p.hist.push({ n: p.n, data: new Date().toISOString().slice(0, 10), titulo: p.TL.titulo, sinopse: p.TL.sinopse }); fs.writeFileSync(histDe(p.gid), JSON.stringify(p.hist, null, 1)); }
    catch (e) { console.error(`❌ postar no servidor ${p.gid}:`, e.message); }
  }
})().catch(e => { console.error("❌", e.stack || e.message); process.exit(1); });
