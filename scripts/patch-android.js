// Depois do "cap add android": permissões (microfone), ícone do Dark e cor da barra.
const fs = require("fs"), path = require("path");
const A = path.join(__dirname, "..", "android", "app", "src", "main");
// 1) permissões + serviço "sempre escutando" + apps que o Dark pode abrir
const mf = path.join(A, "AndroidManifest.xml");
let x = fs.readFileSync(mf, "utf8");
for (const p of ["android.permission.INTERNET", "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS",
  "com.android.alarm.permission.SET_ALARM", "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.POST_NOTIFICATIONS", "android.permission.WAKE_LOCK", "android.permission.ACCESS_WIFI_STATE", "android.permission.ACCESS_NETWORK_STATE", "android.permission.CHANGE_WIFI_MULTICAST_STATE", "android.permission.SCHEDULE_EXACT_ALARM", "android.permission.RECEIVE_BOOT_COMPLETED", "android.permission.FOREGROUND_SERVICE_SPECIAL_USE", "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS"])
  if (!x.includes(`"${p}"`)) x = x.replace("</manifest>", `    <uses-permission android:name="${p}" />\n</manifest>`);
if (!x.includes("<queries>")) x = x.replace("</manifest>", `    <queries>
        <intent><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent>
        <intent><action android:name="android.speech.RecognitionService" /></intent>
        <intent><action android:name="android.intent.action.TTS_SERVICE" /></intent>
        <intent><action android:name="android.intent.action.SET_ALARM" /></intent>
        <intent><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LEANBACK_LAUNCHER" /></intent>
        <intent><action android:name="android.intent.action.VIEW" /><data android:scheme="https" /></intent>
    </queries>
</manifest>`);
if (!x.includes("DarkListenService")) x = x.replace("</application>", `        <service android:name=".DarkListenService" android:exported="false" android:foregroundServiceType="microphone" />
    </application>`);
// TV Box: aparece na tela inicial da TV e instala em aparelho sem tela de toque
if (!x.includes("android.software.leanback")) x = x.replace("<application", `<uses-feature android:name="android.software.leanback" android:required="false" />
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />
    <uses-feature android:name="android.hardware.camera.flash" android:required="false" />
    <application`);
if (!x.includes("LEANBACK_LAUNCHER")) x = x.replace(/(<category android:name="android.intent.category.LAUNCHER"\s*\/>)/, `$1\n                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />`);
if (!x.includes("android:banner")) x = x.replace("<application", `<application android:banner="@drawable/dark_banner"`);
// 📺 IPTV: muitos canais são http:// (sem cadeado) e o player nativo é uma tela própria
if (!x.includes("usesCleartextTraffic")) x = x.replace("<application", `<application android:usesCleartextTraffic="true"`);
if (!x.includes("DarkPlayerActivity")) x = x.replace("</application>", `        <activity android:name=".DarkPlayerActivity" android:exported="false" android:theme="@android:style/Theme.Black.NoTitleBar.Fullscreen" android:screenOrientation="sensorLandscape" android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboard|keyboardHidden|navigation|uiMode" android:launchMode="singleTask" />
    </application>`);
// celular de base ("ponte de casa"): serviço que fica ligado em casa pra mandar o sinal de ligar o PC + volta sozinho quando o celular reinicia
if (!x.includes("DarkBaseService")) x = x.replace("</application>", `        <service android:name=".DarkBaseService" android:exported="false" android:foregroundServiceType="specialUse">
            <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="Ponte de casa: recebe o pedido criptografado de ligar o PC do dono e manda o Wake-on-LAN na rede local" />
        </service>
        <receiver android:name=".DarkBootReceiver" android:exported="true">
            <intent-filter><action android:name="android.intent.action.BOOT_COMPLETED" /><action android:name="android.intent.action.MY_PACKAGE_REPLACED" /></intent-filter>
        </receiver>
    </application>`);
fs.writeFileSync(mf, x);
// código nativo do Dark (plugin + serviço de escuta)
const javaDir = path.join(A, "java", "com", "darkweaver", "app");
for (const f of fs.readdirSync(path.join(__dirname, "..", "native"))) if (f.endsWith(".java")) fs.copyFileSync(path.join(__dirname, "..", "native", f), path.join(javaDir, f));
const ma = path.join(javaDir, "MainActivity.java");
fs.writeFileSync(ma, `package com.darkweaver.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DarkNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`);
// player de vídeo (Media3/ExoPlayer: HLS, DASH, MPEG-TS, RTMP… funciona até em TV Box fraca)
{ const g = path.join(A, "..", "..", "build.gradle"); let t = fs.readFileSync(g, "utf8");
  if (!t.includes("media3-exoplayer")) t = t.replace(/dependencies\s*\{/, `dependencies {
    implementation "androidx.media3:media3-exoplayer:1.5.1"
    implementation "androidx.media3:media3-exoplayer-hls:1.5.1"
    implementation "androidx.media3:media3-exoplayer-dash:1.5.1"
    implementation "androidx.media3:media3-datasource:1.5.1"
    implementation "androidx.media3:media3-ui:1.5.1"`);
  fs.writeFileSync(g, t); }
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
// banner da tela inicial da TV (320x180)
{ const dir = path.join(A, "res", "drawable-xhdpi"); fs.mkdirSync(dir, { recursive: true });
  const ban = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset="1" stop-color="#1a0f3d"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><text x="160" y="112" font-family="DejaVu Sans" font-weight="bold" font-size="56" fill="#fff" text-anchor="middle">DARK</text></svg>`;
  fs.writeFileSync(path.join(dir, "dark_banner.png"), render(ban, 320)); }
fs.rmSync(path.join(A, "res", "mipmap-anydpi-v26"), { recursive: true, force: true }); // usa o ícone acima em todo Android
// 3) cor de fundo da splash/barra
const colors = path.join(A, "res", "values", "colors.xml");
if (!fs.existsSync(colors)) fs.writeFileSync(colors, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n`);
console.log("✅ Android ajustado: microfone, alarme, escuta em segundo plano, plugin do Dark e ícone");
