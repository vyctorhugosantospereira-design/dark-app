// Teste do GitHub: o bot (Node) cifra uma ordem, o DarkPC.exe decifra e responde, e o Node decifra a resposta.
const crypto = require("crypto"), fs = require("fs");
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");
const topics = key => { const h = crypto.createHash("sha256").update(Buffer.concat([Buffer.from("dark-pc-v1:"), key])).digest("hex"); return { cmd: `dpc_${h.slice(0, 22)}_c`, res: `dpc_${h.slice(22, 44)}_r` }; };
function seal(key, obj, aad) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv("aes-256-gcm", key, iv); c.setAAD(Buffer.from(aad)); return Buffer.concat([iv, c.update(Buffer.from(JSON.stringify(obj))), c.final(), c.getAuthTag()]); }
function open(key, buf, aad) { const iv = buf.subarray(0, 12), tag = buf.subarray(buf.length - 16), ct = buf.subarray(12, buf.length - 16); const d = crypto.createDecipheriv("aes-256-gcm", key, iv); d.setAAD(Buffer.from(aad)); d.setAuthTag(tag); return JSON.parse(Buffer.concat([d.update(ct), d.final()]).toString()); }
const [, , mode, dir] = process.argv;
if (mode === "gerar") {
  const key = crypto.randomBytes(32); const T = topics(key);
  fs.writeFileSync(`${dir}/key.bin`, key);
  fs.writeFileSync(`${dir}/codigo.txt`, `darkpc1.${b64u(key)}.${b64u(Buffer.from("https://ntfy.sh"))}`);
  fs.writeFileSync(`${dir}/ordem.txt`, b64u(seal(key, { id: "teste123", op: "desligar", ts: Date.now() }, T.cmd)));
  console.log("vetor gerado", T.cmd);
} else {
  const key = fs.readFileSync(`${dir}/key.bin`); const T = topics(key);
  const [res, body] = fs.readFileSync(`${dir}/saida.txt`, "utf8").trim().split("\n");
  if (res !== T.res) { console.error("FALHOU: tópico de resposta diferente", res, T.res); process.exit(1); }
  const r = open(key, unb64u(body), T.res);
  if (r.id !== "teste123" || r.ok !== true || r.op !== "desligar") { console.error("FALHOU", r); process.exit(1); }
  console.log("OK: criptografia do DarkPC bate com a do bot", r);
}
