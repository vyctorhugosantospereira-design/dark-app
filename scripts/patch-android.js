// Depois do "cap add android": permissões (microfone), ícone do Dark e cor da barra.
const fs = require("fs"), path = require("path");
const A = path.join(__dirname, "..", "android", "app", "src", "main");
// 1) permissões
const mf = path.join(A, "AndroidManifest.xml");
let x = fs.readFileSync(mf, "utf8");
for (const p of ["android.permission.INTERNET", "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS"])
  if (!x.includes(`"${p}"`)) x = x.replace("</manifest>", `    <uses-permission android:name="${p}" />\n</manifest>`);
fs.writeFileSync(mf, x);
// 2) ícone (desenhado aqui mesmo, em todos os tamanhos)
const { Resvg } = require("@resvg/resvg-js");
const font = path.join(path.dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf", "DejaVuSans-Bold.ttf");
const web = [...Array(8)].map((_, i) => { const a = i * Math.PI / 4; return `<line x1="256" y1="256" x2="${256 + 230 * Math.cos(a)}" y2="${256 + 230 * Math.sin(a)}"/>`; }).join("") +
  [70, 130, 190].map(r => `<polygon points="${[...Array(8)].map((_, i) => { const a = i * Math.PI / 4; return `${256 + r * Math.cos(a)},${256 + r * Math.sin(a)}`; }).join(" ")}"/>`).join("");
const svg = shape => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset="1" stop-color="#1a0f3d"/></linearGradient>
<radialGradient id="r" cx=".5" cy=".45" r=".6"><stop offset="0" stop-color="#a78bfa" stop-opacity=".55"/><stop offset="1" stop-color="#a78bfa" stop-opacity="0"/></radialGradient>
<clipPath id="c">${shape === "round" ? '<circle cx="256" cy="256" r="256"/>' : '<rect width="512" height="512" rx="112"/>'}</clipPath></defs>
<g clip-path="url(#c)"><rect width="512" height="512" fill="url(#g)"/><rect width="512" height="512" fill="url(#r)"/>
<g stroke="#ffffff" stroke-opacity=".16" stroke-width="5" fill="none">${web}</g>
<text x="256" y="345" font-family="DejaVu Sans" font-weight="bold" font-size="290" fill="#fff" text-anchor="middle">D</text></g></svg>`;
const render = (s, w) => new Resvg(s, { font: { fontFiles: [font], loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" }, fitTo: { mode: "width", value: w } }).render().asPng();
const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
for (const [d, w] of Object.entries(sizes)) {
  const dir = path.join(A, "res", `mipmap-${d}`); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ic_launcher.png"), render(svg("square"), w));
  fs.writeFileSync(path.join(dir, "ic_launcher_round.png"), render(svg("round"), w));
  fs.writeFileSync(path.join(dir, "ic_launcher_foreground.png"), render(svg("square"), w));
}
fs.rmSync(path.join(A, "res", "mipmap-anydpi-v26"), { recursive: true, force: true }); // usa o ícone acima em todo Android
// 3) cor de fundo da splash/barra
const colors = path.join(A, "res", "values", "colors.xml");
if (!fs.existsSync(colors)) fs.writeFileSync(colors, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n`);
console.log("✅ Android ajustado: microfone liberado + ícone do Dark");
