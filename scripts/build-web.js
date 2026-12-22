// Deixa o app compatível com TV Box / celular com WebView antigo (Chrome 55+):
// transforma o JavaScript moderno em JavaScript antigo e coloca os pedaços que faltam (polyfills).
const fs = require("fs"), path = require("path");
const esbuild = require("esbuild"), acorn = require("acorn");
const www = process.argv[2] || path.join(__dirname, "..", "www");
const POLY = `/* polyfills p/ WebView antigo */
if (!String.prototype.padStart) String.prototype.padStart = function (n, s) { var t = String(this); s = s === undefined ? " " : String(s); while (t.length < n) t = s + t; return t.length > n && s.length > 1 ? t.slice(t.length - n) : t; };
if (!String.prototype.padEnd) String.prototype.padEnd = function (n, s) { var t = String(this); s = s === undefined ? " " : String(s); while (t.length < n) t += s; return t.slice(0, Math.max(n, String(this).length)); };
if (typeof Promise !== "undefined" && !Promise.prototype.finally) Promise.prototype.finally = function (f) { return this.then(function (v) { return Promise.resolve(f()).then(function () { return v; }); }, function (e) { return Promise.resolve(f()).then(function () { throw e; }); }); };
if (!Array.prototype.at) Array.prototype.at = function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; };
if (!Object.fromEntries) Object.fromEntries = function (it) { var o = {}; Array.from(it).forEach(function (p) { o[p[0]] = p[1]; }); return o; };
`;
for (const nome of ["app.js", "novo.js"]) {
  const file = path.join(www, nome);
  const out = esbuild.transformSync(fs.readFileSync(file, "utf8"), { target: "chrome55", loader: "js", banner: nome === "app.js" ? POLY : "", legalComments: "none" }).code;
  acorn.parse(out, { ecmaVersion: 2017, sourceType: "script" }); // garante: só sintaxe que o Chrome 55 entende (inclusive as regex)
  fs.writeFileSync(file, out);
  console.log(`${nome} pronto pra WebView antigo (${(out.length / 1024).toFixed(0)} KB)`);
}
