// DarkPC — app do Dark pro PC (janela com as mesmas telas do celular, ícone perto do relógio, Ctrl+Alt+D) + deixa o Dark desligar / reiniciar / suspender / bloquear este PC.
// Escuta as ordens pela ponte criptografada (ntfy.sh + AES-256-GCM, mesma do app do Dark) e avisa a cada minuto que está ligado
// (com o endereço da placa de rede, pro celular conseguir LIGAR o PC por Wake-on-LAN).
// 1ª vez: copie o código que o Dark mandou no "!pc" e abra o DarkPC.exe — ele se instala e passa a iniciar com o Windows.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;

namespace DarkPC
{
    static class Program
    {
        static byte[] Key; static string Relay, Cmd, Res;
        static readonly HttpClient Http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "DarkPC");
        static readonly string ConfigFile = Path.Combine(Dir, "codigo.txt");
        static readonly string LogFile = Path.Combine(Dir, "log.txt");
        static readonly Dictionary<string, long> Seen = new Dictionary<string, long>();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int MessageBoxW(IntPtr h, string text, string caption, uint type);
        [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr h);
        [DllImport("user32.dll")] static extern bool CloseClipboard();
        [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
        [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
        [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
        [DllImport("user32.dll")] static extern bool LockWorkStation();
        [DllImport("powrprof.dll")] static extern bool SetSuspendState(bool hibernate, bool force, bool disableWake);

        static void Msg(string t) { try { MessageBoxW(IntPtr.Zero, t, "DarkPC", 0x40); } catch { } }
        static void Log(string t) { try { Directory.CreateDirectory(Dir); File.AppendAllText(LogFile, DateTime.Now.ToString("dd/MM HH:mm:ss") + " " + t + Environment.NewLine); var fi = new FileInfo(LogFile); if (fi.Length > 200000) File.WriteAllText(LogFile, ""); } catch { } }

        static string Clipboard()
        {
            try
            {
                if (!OpenClipboard(IntPtr.Zero)) return "";
                try { var h = GetClipboardData(13); if (h == IntPtr.Zero) return ""; var p = GlobalLock(h); var s = Marshal.PtrToStringUni(p); GlobalUnlock(h); return s ?? ""; }
                finally { CloseClipboard(); }
            }
            catch { return ""; }
        }

        // ---------- código / chave / tópicos (igual ao pc.js do bot) ----------
        static byte[] Unb64u(string s) { s = s.Replace('-', '+').Replace('_', '/'); while (s.Length % 4 != 0) s += "="; return Convert.FromBase64String(s); }
        static string B64u(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        static bool LoadCode(string code)
        {
            var parts = (code ?? "").Trim().Split('.');
            if (parts.Length != 3 || parts[0] != "darkpc1") return false;
            var k = Unb64u(parts[1]); if (k.Length != 32) return false;
            Key = k; Relay = Encoding.UTF8.GetString(Unb64u(parts[2])).TrimEnd('/');
            var h = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("dark-pc-v1:").Concat(k).ToArray())).ToLowerInvariant();
            Cmd = "dpc_" + h.Substring(0, 22) + "_c"; Res = "dpc_" + h.Substring(22, 22) + "_r";
            return true;
        }
        static byte[] Seal(byte[] data, string aad)
        {
            var iv = RandomNumberGenerator.GetBytes(12); var ct = new byte[data.Length]; var tag = new byte[16];
            using (var g = new AesGcm(Key, 16)) g.Encrypt(iv, data, ct, tag, Encoding.UTF8.GetBytes(aad));
            return iv.Concat(ct).Concat(tag).ToArray();
        }
        static byte[] Open(byte[] all, string aad)
        {
            var iv = all.Take(12).ToArray(); var tag = all.Skip(all.Length - 16).ToArray(); var ct = all.Skip(12).Take(all.Length - 28).ToArray(); var pt = new byte[ct.Length];
            using (var g = new AesGcm(Key, 16)) g.Decrypt(iv, ct, tag, pt, Encoding.UTF8.GetBytes(aad));
            return pt;
        }
        static string Json(Action<Utf8JsonWriter> w) { using var ms = new MemoryStream(); using (var j = new Utf8JsonWriter(ms)) { j.WriteStartObject(); w(j); j.WriteEndObject(); } return Encoding.UTF8.GetString(ms.ToArray()); }

        static async Task Publish(string json)
        {
            var sealedBytes = Seal(Encoding.UTF8.GetBytes(json), Res);
            var body = B64u(sealedBytes);
            using var c = new CancellationTokenSource(20000);
            if (body.Length <= 3500) { await Http.PostAsync(Relay + "/" + Res, new StringContent(body), c.Token); return; }
            using var req = new HttpRequestMessage(HttpMethod.Put, Relay + "/" + Res) { Content = new ByteArrayContent(sealedBytes) };
            req.Headers.Add("Filename", "r.bin"); req.Headers.Add("X-Message", "att");
            await Http.SendAsync(req, c.Token);
        }

        static string Mac()
        {
            try
            {
                var bad = new[] { "virtual", "hyper-v", "vmware", "virtualbox", "bluetooth", "tap", "vpn", "loopback", "wan miniport", "pseudo" };
                var nics = NetworkInterface.GetAllNetworkInterfaces()
                    .Where(n => n.OperationalStatus == OperationalStatus.Up && n.GetPhysicalAddress().GetAddressBytes().Length == 6 && !bad.Any(b => n.Description.ToLowerInvariant().Contains(b)))
                    .OrderBy(n => n.NetworkInterfaceType == NetworkInterfaceType.Ethernet ? 0 : 1).ToList();
                var b = nics.FirstOrDefault()?.GetPhysicalAddress().GetAddressBytes();
                return b == null ? "" : string.Join(":", b.Select(x => x.ToString("X2")));
            }
            catch { return ""; }
        }

        // ---------- programas do PC (Menu Iniciar) ----------
        static readonly Dictionary<string, string> Fixos = new Dictionary<string, string> {
            { "calculadora", "calc.exe" }, { "bloco de notas", "notepad.exe" }, { "notepad", "notepad.exe" }, { "explorador", "explorer.exe" },
            { "arquivos", "explorer.exe" }, { "explorer", "explorer.exe" }, { "configuracoes", "ms-settings:" }, { "configurações", "ms-settings:" },
            { "gerenciador de tarefas", "taskmgr.exe" }, { "cmd", "cmd.exe" }, { "prompt", "cmd.exe" }, { "paint", "mspaint.exe" }, { "terminal", "wt.exe" },
        };
        static string Norm(string s) { s = (s ?? "").ToLowerInvariant().Normalize(NormalizationForm.FormD); var sb = new StringBuilder(); foreach (var ch in s) if (System.Globalization.CharUnicodeInfo.GetUnicodeCategory(ch) != System.Globalization.UnicodeCategory.NonSpacingMark) sb.Append(char.IsLetterOrDigit(ch) ? ch : ' '); return string.Join(" ", sb.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries)); }
        static List<(string nome, string path)> Apps()
        {
            var dirs = new[] { Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu), Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory) };
            var list = new List<(string, string)>(); var seen = new HashSet<string>();
            foreach (var d in dirs)
            {
                if (string.IsNullOrEmpty(d) || !Directory.Exists(d)) continue;
                IEnumerable<string> files; try { files = Directory.EnumerateFiles(d, "*.*", SearchOption.AllDirectories).Where(f => f.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase) || f.EndsWith(".url", StringComparison.OrdinalIgnoreCase)).ToList(); } catch { continue; }
                foreach (var f in files)
                {
                    var n = Path.GetFileNameWithoutExtension(f);
                    var nn = Norm(n);
                    if (nn.Contains("uninstall") || nn.Contains("desinstal") || nn.Contains("readme") || nn.Contains("leia") || nn.Contains("help") || nn.Contains("ajuda") || !seen.Add(nn)) continue;
                    list.Add((n, f));
                }
            }
            return list.OrderBy(x => x.Item1).ToList();
        }
        static (bool, string) Abrir(string nome)
        {
            var q = Norm(nome);
            if (q.Length == 0) return (false, "qual programa?");
            if (nome.StartsWith("http")) { Process.Start(new ProcessStartInfo(nome) { UseShellExecute = true }); return (true, nome); }
            // link de jogo: steam://rungameid/730, com.epicgames.launcher://apps/Fortnite?action=launch, roblox://... (abre pelo programa dono do link)
            if (System.Text.RegularExpressions.Regex.IsMatch(nome.Trim(), @"^[a-z][a-z0-9+.\-]{1,40}://\S+$", System.Text.RegularExpressions.RegexOptions.IgnoreCase) && !nome.Trim().StartsWith("file:", StringComparison.OrdinalIgnoreCase))
            { Process.Start(new ProcessStartInfo(nome.Trim()) { UseShellExecute = true }); return (true, nome.Trim()); }
            // caminho de arquivo (ex.: C:\ARK\start.bat do servidor): abre na pasta dele
            var cam = Environment.ExpandEnvironmentVariables(nome.Trim().Trim('"'));
            if ((cam.Contains(":\\") || cam.StartsWith("\\\\")) && (File.Exists(cam) || Directory.Exists(cam)))
            {
                var psi = new ProcessStartInfo(cam) { UseShellExecute = true };
                if (File.Exists(cam)) psi.WorkingDirectory = Path.GetDirectoryName(cam);
                Process.Start(psi); return (true, Path.GetFileName(cam));
            }
            foreach (var kv in Fixos) if (Norm(kv.Key) == q) { Process.Start(new ProcessStartInfo(kv.Value) { UseShellExecute = true }); return (true, kv.Key); }
            (string nome, string path) best = (null, null); int bs = 0;
            foreach (var a in Apps())
            {
                var n = Norm(a.nome); int sc = n == q ? 100 : n.StartsWith(q) ? 80 : (" " + n + " ").Contains(" " + q + " ") ? 70 : n.Contains(q) ? 55 : q.Contains(n) && n.Length > 3 ? 40 : 0;
                if (sc > bs || (sc == bs && sc > 0 && a.nome.Length < best.nome.Length)) { bs = sc; best = a; }
            }
            if (best.path == null) return (false, "não achei \"" + nome + "\" no PC");
            Process.Start(new ProcessStartInfo(best.path) { UseShellExecute = true });
            return (true, best.nome);
        }
        static (bool, string) Fechar(string nome)
        {
            var q = Norm(nome).Replace(" ", ""); if (q.Length < 2) return (false, "qual programa?");
            int n = 0; var nomes = new HashSet<string>();
            foreach (var p in Process.GetProcesses())
            {
                try
                {
                    var pn = Norm(p.ProcessName).Replace(" ", ""); var t = Norm(p.MainWindowTitle).Replace(" ", "");
                    if (pn == "darkpc" || pn == "explorer" || pn == "svchost" || pn == "csrss" || pn == "winlogon") continue;
                    if (pn == q || pn.StartsWith(q) || (q.Length > 3 && pn.Contains(q)) || (p.MainWindowHandle != IntPtr.Zero && q.Length > 3 && t.Contains(q)))
                    { p.Kill(true); n++; nomes.Add(p.ProcessName); }
                }
                catch { }
            }
            return n > 0 ? (true, string.Join(", ", nomes)) : (false, "\"" + nome + "\" não tá aberto");
        }

        // ---------- TRAVA DO DARK: tela preta por cima de tudo, teclado bloqueado; destrava pelo app ----------
        // (Ctrl+Alt+Del continua funcionando — é do Windows e nenhum programa consegue bloquear)
        delegate IntPtr WndProcD(IntPtr h, uint m, IntPtr w, IntPtr l);
        delegate IntPtr HookProcD(int code, IntPtr w, IntPtr l);
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct WNDCLASSEX { public uint cbSize, style; public IntPtr lpfnWndProc; public int cbClsExtra, cbWndExtra; public IntPtr hInstance, hIcon, hCursor, hbrBackground; public string lpszMenuName, lpszClassName; public IntPtr hIconSm; }
        [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public int x, y; }
        [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
        [StructLayout(LayoutKind.Sequential)] struct PAINTSTRUCT { public IntPtr hdc; public int fErase; public RECT rc; public int fRestore, fIncUpdate; [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] rgb; }
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassExW(ref WNDCLASSEX c);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr p);
        [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr h, uint m, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern int GetMessageW(out MSG m, IntPtr h, uint a, uint b);
        [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
        [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG m);
        [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
        [DllImport("user32.dll")] static extern void PostQuitMessage(int c);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string n);
        [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
        [DllImport("user32.dll")] static extern IntPtr SetWindowsHookExW(int id, HookProcD p, IntPtr mod, uint thread);
        [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern IntPtr BeginPaint(IntPtr h, out PAINTSTRUCT ps);
        [DllImport("user32.dll")] static extern bool EndPaint(IntPtr h, ref PAINTSTRUCT ps);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int DrawTextW(IntPtr dc, string t, int n, ref RECT r, uint f);
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
        [DllImport("gdi32.dll")] static extern uint SetTextColor(IntPtr dc, uint c);
        [DllImport("gdi32.dll")] static extern int SetBkMode(IntPtr dc, int m);
        [DllImport("gdi32.dll")] static extern IntPtr CreateSolidBrush(uint c);
        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFontW(int h, int w, int e, int o, int weight, uint i, uint u, uint s, uint cs, uint op, uint cp, uint q, uint pf, string face);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr h, IntPtr id, uint ms, IntPtr f);
        [DllImport("user32.dll")] static extern bool ClipCursor(ref RECT r);
        [DllImport("user32.dll")] static extern bool ClipCursor(IntPtr r);
        static WndProcD wndProcRef; static HookProcD hookRef; static IntPtr lockHwnd = IntPtr.Zero, hookK = IntPtr.Zero, hookM = IntPtr.Zero; static volatile bool travado;
        const uint WM_APP_UNLOCK = 0x8001;
        static IntPtr LockWnd(IntPtr h, uint m, IntPtr w, IntPtr l)
        {
            switch (m)
            {
                case 0x000F: // WM_PAINT
                    var dc = BeginPaint(h, out var ps); GetClientRect(h, out var rc);
                    SetBkMode(dc, 1); SetTextColor(dc, 0x00F65C8B); // roxo
                    SelectObject(dc, CreateFontW(72, 0, 0, 0, 800, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI"));
                    var r1 = rc; r1.b = rc.b / 2; DrawTextW(dc, "PC travado pelo Dark", -1, ref r1, 0x25);
                    SetTextColor(dc, 0x009B928D);
                    SelectObject(dc, CreateFontW(30, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI"));
                    var r2 = rc; r2.t = rc.b / 2 + 10; r2.b = r2.t + 80; DrawTextW(dc, "destrava pelo app do Dark", -1, ref r2, 0x25);
                    EndPaint(h, ref ps); return IntPtr.Zero;
                case 0x0113: // WM_TIMER: fica sempre por cima
                    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); SetForegroundWindow(h); return IntPtr.Zero;
                case 0x0010: return travado ? IntPtr.Zero : DefWindowProcW(h, m, w, l); // WM_CLOSE: ignora enquanto travado
                case WM_APP_UNLOCK: travado = false; DestroyWindow(h); return IntPtr.Zero;
                case 0x0002: PostQuitMessage(0); return IntPtr.Zero; // WM_DESTROY
            }
            return DefWindowProcW(h, m, w, l);
        }
        static IntPtr BlockKeys(int code, IntPtr w, IntPtr l) => code >= 0 && travado ? new IntPtr(1) : CallNextHookEx(IntPtr.Zero, code, w, l);
        static void Travar()
        {
            if (travado) return; travado = true;
            var t = new Thread(() =>
            {
                try
                {
                    wndProcRef = LockWnd; hookRef = BlockKeys;
                    var inst = GetModuleHandleW(null);
                    var wc = new WNDCLASSEX { cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(), lpfnWndProc = Marshal.GetFunctionPointerForDelegate(wndProcRef), hInstance = inst, hbrBackground = CreateSolidBrush(0x00141211), lpszClassName = "DarkTrava" };
                    RegisterClassExW(ref wc);
                    int x = GetSystemMetrics(76), y = GetSystemMetrics(77), w = GetSystemMetrics(78), h = GetSystemMetrics(79); // tela virtual (todos os monitores)
                    lockHwnd = CreateWindowExW(0x00000008 | 0x00000080, "DarkTrava", "Dark", 0x80000000 | 0x10000000, x, y, w, h, IntPtr.Zero, IntPtr.Zero, inst, IntPtr.Zero);
                    hookK = SetWindowsHookExW(13, hookRef, inst, 0); // teclado
                    var clip = new RECT { l = x, t = y, r = x + 1, b = y + 1 }; ClipCursor(ref clip); // prende o mouse no canto
                    SetTimer(lockHwnd, new IntPtr(1), 500, IntPtr.Zero);
                    SetForegroundWindow(lockHwnd);
                    while (GetMessageW(out var msg, IntPtr.Zero, 0, 0) > 0) { TranslateMessage(ref msg); DispatchMessageW(ref msg); }
                }
                catch (Exception e) { Log("trava: " + e.Message); }
                finally { if (hookK != IntPtr.Zero) UnhookWindowsHookEx(hookK); hookK = IntPtr.Zero; ClipCursor(IntPtr.Zero); lockHwnd = IntPtr.Zero; travado = false; }
            }) { IsBackground = true };
            t.SetApartmentState(ApartmentState.STA); t.Start();
        }
        static void Destravar() { if (lockHwnd != IntPtr.Zero) PostMessageW(lockHwnd, WM_APP_UNLOCK, IntPtr.Zero, IntPtr.Zero); travado = false; }

        // ---------- 📊 MONITOR: CPU, RAM, disco, temperatura, GPU, tempo ligado, o que mais pesa ----------
        [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
        [StructLayout(LayoutKind.Sequential)] struct MEMSTAT { public uint len, load; public ulong total, avail, tpf, apf, tv, av, ave; }
        [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MEMSTAT m);
        static double cpuUso()
        {
            GetSystemTimes(out var i1, out var k1, out var u1); Thread.Sleep(400); GetSystemTimes(out var i2, out var k2, out var u2);
            double tot = (k2 - k1) + (u2 - u1), idle = i2 - i1; return tot <= 0 ? 0 : Math.Round(Math.Max(0, Math.Min(100, (tot - idle) * 100.0 / tot)), 1);
        }
        static string PS(string script, int ms = 8000)
        {
            try
            {
                var enc = Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
                var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand " + enc) { CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true };
                using var p = Process.Start(psi); var o = p.StandardOutput.ReadToEndAsync();
                if (!p.WaitForExit(ms)) { try { p.Kill(true); } catch { } return ""; }
                return (o.Result ?? "").Trim();
            }
            catch { return ""; }
        }
        static double? tempCache; static double? gpuCache; static long tempEm, gpuEm;
        static double? Temperatura()
        {
            var agora = Environment.TickCount64; if (agora - tempEm < 60000) return tempCache; tempEm = agora;
            var o = PS("try{$t=Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop|Select-Object -First 1;[math]::Round($t.CurrentTemperature/10-273.15,1)}catch{''}", 6000);
            tempCache = double.TryParse(o.Replace(',', '.'), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var v) && v > 5 && v < 120 ? v : (double?)null;
            return tempCache;
        }
        static double? Gpu()
        {
            var agora = Environment.TickCount64; if (agora - gpuEm < 15000) return gpuCache; gpuEm = agora;
            var o = PS("try{$s=(Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction Stop).CounterSamples|Measure-Object CookedValue -Sum;[math]::Round([math]::Min(100,$s.Sum),1)}catch{''}", 7000);
            gpuCache = double.TryParse(o.Replace(',', '.'), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var v) ? v : (double?)null;
            return gpuCache;
        }
        static void Monitor(Utf8JsonWriter j)
        {
            j.WriteNumber("cpu", cpuUso());
            var m = new MEMSTAT { len = (uint)Marshal.SizeOf<MEMSTAT>() };
            if (GlobalMemoryStatusEx(ref m)) { j.WriteNumber("ramUso", m.load); j.WriteNumber("ramTotalGB", Math.Round(m.total / 1073741824.0, 1)); j.WriteNumber("ramLivreGB", Math.Round(m.avail / 1073741824.0, 1)); }
            try { var d = new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory)); j.WriteNumber("discoLivreGB", Math.Round(d.AvailableFreeSpace / 1073741824.0, 0)); j.WriteNumber("discoTotalGB", Math.Round(d.TotalSize / 1073741824.0, 0)); } catch { }
            j.WriteNumber("ligadoMin", Environment.TickCount64 / 60000);
            var t = Temperatura(); if (t.HasValue) j.WriteNumber("temp", t.Value); else j.WriteNull("temp");
            var g = Gpu(); if (g.HasValue) j.WriteNumber("gpu", g.Value); else j.WriteNull("gpu");
            j.WriteStartArray("top");
            try
            {
                foreach (var x in Process.GetProcesses().GroupBy(p => p.ProcessName).Select(gr => new { n = gr.Key, mb = gr.Sum(p => { try { return p.WorkingSet64; } catch { return 0L; } }) / 1048576 }).OrderByDescending(x => x.mb).Take(6))
                { j.WriteStartObject(); j.WriteString("n", x.n); j.WriteNumber("mb", x.mb); j.WriteEndObject(); }
            }
            catch { }
            j.WriteEndArray();
        }

        // ---------- ⏯️ MÍDIA: volume, play/pause, próxima (teclas de mídia do Windows: funciona com Spotify, YouTube, etc.) ----------
        [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
        static void Tecla(params byte[] vks) { foreach (var v in vks) keybd_event(v, 0, 0, UIntPtr.Zero); foreach (var v in vks.Reverse()) keybd_event(v, 0, 2, UIntPtr.Zero); }
        static (bool, string) Midia(string a)
        {
            switch (a)
            {
                case "play": Tecla(0xB3); return (true, "⏯️");
                case "proxima": Tecla(0xB0); return (true, "⏭️");
                case "anterior": Tecla(0xB1); return (true, "⏮️");
                case "mais": for (int i = 0; i < 5; i++) Tecla(0xAF); return (true, "🔊 +10%");
                case "menos": for (int i = 0; i < 5; i++) Tecla(0xAE); return (true, "🔉 -10%");
                case "mudo": Tecla(0xAD); return (true, "🔇");
            }
            if (int.TryParse(a, out var pct) && pct >= 0 && pct <= 100) { for (int i = 0; i < 50; i++) Tecla(0xAE); for (int i = 0; i < pct / 2; i++) Tecla(0xAF); return (true, "🔊 " + pct + "%"); }
            return (false, "comando de mídia inválido");
        }

        // ---------- 🎬 CLIPE: atalho de "gravar os últimos 30 s" (Xbox Game Bar / NVIDIA / AMD) ----------
        static (bool, string) Clipe(string qual)
        {
            if (qual == "nvidia") { Tecla(0x12, 0x79); return (true, "NVIDIA (Alt+F10)"); }
            if (qual == "amd") { Tecla(0x11, 0x10, 0x53); return (true, "AMD (Ctrl+Shift+S)"); }
            Tecla(0x5B, 0x12, 0x47); return (true, "Xbox Game Bar (Win+Alt+G)");
        }

        // ---------- 📺 TELA: print da tela principal em JPEG (pequeno, pra ir pelo correio) ----------
        static string Tela(int largura, int qual)
        {
            var arq = Path.Combine(Path.GetTempPath(), "dark_tela.jpg"); try { File.Delete(arq); } catch { }
            PS("Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();' -Name U -Namespace W; [W.U]::SetProcessDPIAware()|Out-Null;" +
               "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds;" +
               "$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);" +
               "$w=[int]" + largura + "; $h=[int]($b.Height*$w/$b.Width); $s=New-Object System.Drawing.Bitmap $bmp,$w,$h;" +
               "$e=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|Where-Object{$_.MimeType -eq 'image/jpeg'}; $p=New-Object System.Drawing.Imaging.EncoderParameters 1;" +
               "$p.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality),([long]" + qual + "); $s.Save('" + arq.Replace("'", "''") + "',$e,$p)", 10000);
            if (!File.Exists(arq)) return null;
            var b = File.ReadAllBytes(arq); try { File.Delete(arq); } catch { }
            return Convert.ToBase64String(b);
        }

        // ---------- 📁 ARQUIVOS: listar pastas do usuário, mandar pro celular (em pedaços) e receber do celular ----------
        const int PEDACO = 700000;
        static readonly string Home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        static string PastaRecebidos => Path.Combine(Home, "Downloads", "Dark");
        static string Atalho(string k) => k switch
        {
            "downloads" => Path.Combine(Home, "Downloads"), "desktop" => Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            "documentos" => Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "imagens" => Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
            "videos" => Environment.GetFolderPath(Environment.SpecialFolder.MyVideos), "recebidos" => PastaRecebidos, _ => null,
        };
        // só deixa mexer dentro da pasta do usuário (não mexe no Windows nem em outros usuários)
        static string Seguro(string p)
        {
            var full = Path.GetFullPath(Atalho(p) ?? p);
            if (!full.StartsWith(Path.GetFullPath(Home), StringComparison.OrdinalIgnoreCase)) throw new Exception("só dá pra mexer nas tuas pastas (Downloads, Área de trabalho, Documentos...)");
            var n = full.ToLowerInvariant(); if (n.Contains("\\appdata\\") || n.Contains("darkpc")) throw new Exception("pasta protegida");
            return full;
        }
        static void Listar(string p, Utf8JsonWriter j)
        {
            if (p == "recebidos") Directory.CreateDirectory(PastaRecebidos);
            var d = new DirectoryInfo(Seguro(p)); if (!d.Exists) throw new Exception("pasta não existe");
            j.WriteString("pasta", d.FullName); j.WriteString("pai", d.Parent != null && d.Parent.FullName.StartsWith(Home, StringComparison.OrdinalIgnoreCase) ? d.Parent.FullName : "");
            j.WriteStartArray("itens");
            foreach (var x in d.EnumerateDirectories().Where(x => (x.Attributes & FileAttributes.Hidden) == 0).OrderBy(x => x.Name).Take(80)) { j.WriteStartObject(); j.WriteString("n", x.Name); j.WriteBoolean("dir", true); j.WriteEndObject(); }
            foreach (var x in d.EnumerateFiles().Where(x => (x.Attributes & FileAttributes.Hidden) == 0).OrderByDescending(x => x.LastWriteTimeUtc).Take(150)) { j.WriteStartObject(); j.WriteString("n", x.Name); j.WriteNumber("kb", x.Length / 1024); j.WriteNumber("t", new DateTimeOffset(x.LastWriteTimeUtc).ToUnixTimeMilliseconds()); j.WriteEndObject(); }
            j.WriteEndArray();
        }
        static void Pedaco(string arg, Utf8JsonWriter j)
        {
            var a = JsonDocument.Parse(arg).RootElement; var f = new FileInfo(Seguro(a.GetProperty("p").GetString())); int i = a.GetProperty("i").GetInt32();
            if (!f.Exists) throw new Exception("arquivo não existe"); if (f.Length > 50L * 1024 * 1024) throw new Exception("arquivo grande demais (máx 50 MB)");
            int total = (int)Math.Max(1, (f.Length + PEDACO - 1) / PEDACO);
            using var fs = f.OpenRead(); fs.Seek((long)i * PEDACO, SeekOrigin.Begin); var buf = new byte[Math.Min(PEDACO, Math.Max(0, f.Length - (long)i * PEDACO))]; int lidos = 0; while (lidos < buf.Length) { int n = fs.Read(buf, lidos, buf.Length - lidos); if (n <= 0) break; lidos += n; }
            j.WriteString("nome", f.Name); j.WriteNumber("i", i); j.WriteNumber("total", total); j.WriteNumber("tamanho", f.Length); j.WriteString("b64", Convert.ToBase64String(buf, 0, lidos));
        }
        static void Gravar(JsonElement d, Utf8JsonWriter j)
        {
            var nome = Path.GetFileName(d.GetProperty("nome").GetString() ?? "arquivo"); if (string.IsNullOrWhiteSpace(nome)) nome = "arquivo";
            int i = d.GetProperty("i").GetInt32(), total = d.GetProperty("total").GetInt32(); var b = Convert.FromBase64String(d.GetProperty("b64").GetString());
            Directory.CreateDirectory(PastaRecebidos); var alvo = Path.Combine(PastaRecebidos, nome);
            using (var fs = new FileStream(alvo, i == 0 ? FileMode.Create : FileMode.Append)) fs.Write(b, 0, b.Length);
            j.WriteString("caminho", alvo); j.WriteBoolean("fim", i >= total - 1);
            if (i >= total - 1) Log("recebi do celular: " + alvo);
        }

        // ---------- 🔒 SEGURANÇA: avisa quando o PC liga e quando alguém destrava ----------
        static async Task Vigia()
        {
            bool travadoAntes = Process.GetProcessesByName("LogonUI").Length > 0;
            try { await Publish(Json(j => { j.WriteBoolean("hb", true); j.WriteString("evento", "ligou"); j.WriteString("nome", Environment.MachineName); j.WriteString("mac", Mac()); j.WriteBoolean("travado", travado); })); } catch { }
            while (true)
            {
                await Task.Delay(3000);
                bool agora;
                try { agora = Process.GetProcessesByName("LogonUI").Length > 0; } catch { continue; }
                if (travadoAntes && !agora) { try { await Publish(Json(j => { j.WriteBoolean("hb", true); j.WriteString("evento", "destravou"); j.WriteString("nome", Environment.MachineName); j.WriteBoolean("travado", travado); })); } catch { } }
                travadoAntes = agora;
            }
        }

        // ---------- ordens ----------
        static (bool ok, string erro, Action depois) Run(string op, string arg, Utf8JsonWriter dados, JsonElement extra)
        {
            switch (op)
            {
                case "monitor": Monitor(dados); return (true, null, null);
                case "midia": { var r = Midia(arg); dados.WriteString("feito", r.Item2); return (r.Item1, r.Item1 ? null : r.Item2, null); }
                case "clipe": { var r = Clipe(arg); dados.WriteString("feito", r.Item2); return (true, null, null); }
                case "tela": { int w = int.TryParse(arg, out var x) && x >= 320 && x <= 1600 ? x : 960; var b = Tela(w, 55); if (b != null && b.Length > 1000000) b = Tela(640, 40); if (b == null) return (false, "não consegui tirar o print (o PC tá bloqueado?)", null); dados.WriteString("jpg", b); return (true, null, null); }
                case "listar": Listar(string.IsNullOrEmpty(arg) ? "downloads" : arg, dados); return (true, null, null);
                case "pedaco": Pedaco(arg, dados); return (true, null, null);
                case "gravar": if (extra.ValueKind != JsonValueKind.Object) return (false, "sem dados", null); Gravar(extra, dados); return (true, null, null);
                case "abrir": { var r = Abrir(arg); if (r.Item1) dados.WriteString("app", r.Item2); return (r.Item1, r.Item1 ? null : r.Item2, null); }
                case "fechar": { var r = Fechar(arg); if (r.Item1) dados.WriteString("app", r.Item2); return (r.Item1, r.Item1 ? null : r.Item2, null); }
                case "apps": { dados.WriteStartArray("apps"); foreach (var a in Apps().Take(400)) dados.WriteStringValue(a.nome); dados.WriteEndArray(); return (true, null, null); }
                case "travar": return (true, null, () => Travar());
                case "destravar": { bool estava = travado; Destravar(); dados.WriteBoolean("estava", estava); return (true, null, null); }
                case "bloquear_windows": return (true, null, () => LockWorkStation());
                case "desligar": return (true, null, () => Process.Start(new ProcessStartInfo("shutdown", "/s /t 30 /c \"Dark: desligando o PC em 30 segundos\"") { CreateNoWindow = true, UseShellExecute = false }));
                case "reiniciar": return (true, null, () => Process.Start(new ProcessStartInfo("shutdown", "/r /t 30 /c \"Dark: reiniciando o PC em 30 segundos\"") { CreateNoWindow = true, UseShellExecute = false }));
                case "cancelar": return (true, null, () => Process.Start(new ProcessStartInfo("shutdown", "/a") { CreateNoWindow = true, UseShellExecute = false }));
                case "bloquear": return (true, null, () => Travar());
                case "suspender": return (true, null, () => { Thread.Sleep(1500); SetSuspendState(false, false, false); });
                case "status": return (true, null, null);
                default: return (false, "ordem desconhecida: " + op, null);
            }
        }

        static Task Handle(string topicMsg) { byte[] b; try { b = Unb64u(topicMsg); } catch { return Task.CompletedTask; } return HandleBytes(b); }
        static async Task HandleBytes(byte[] sealedBytes)
        {
            JsonElement m;
            try { m = JsonDocument.Parse(Open(sealedBytes, Cmd)).RootElement; } catch { return; } // não é pra mim
            var id = m.GetProperty("id").GetString(); var op = m.GetProperty("op").GetString(); var ts = m.GetProperty("ts").GetInt64();
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (Math.Abs(now - ts) > 5 * 60000 || Seen.ContainsKey(id)) return; // velho ou repetido
            Seen[id] = now; foreach (var k in Seen.Where(x => now - x.Value > 600000).Select(x => x.Key).ToList()) Seen.Remove(k);
            var arg = m.TryGetProperty("arg", out var ae) ? ae.GetString() : "";
            var extra = m.TryGetProperty("dados", out var de) ? de : default;
            (bool ok, string erro, Action depois) r = (false, "erro", null);
            var json = Json(j => {
                j.WriteString("id", id);
                try { r = Run(op, arg, j, extra); } catch (Exception e) { r = (false, e.Message, null); }
                j.WriteBoolean("ok", r.ok); if (r.erro != null) j.WriteString("error", r.erro);
                j.WriteBoolean("travado", travado);
            });
            if (op != "monitor" && op != "tela" && op != "pedaco") Log("ordem: " + op + " " + (arg.Length > 80 ? arg.Substring(0, 80) : arg) + (r.ok ? " ok" : " erro " + r.erro));
            await Publish(json).ContinueWith(_ => { });
            try { r.depois?.Invoke(); } catch (Exception e) { Log("falhou: " + e.Message); }
        }

        static async Task Heartbeat()
        {
            while (true)
            {
                try { await Publish(Json(j => { j.WriteBoolean("hb", true); j.WriteString("nome", Environment.MachineName); j.WriteString("mac", Mac()); j.WriteBoolean("travado", travado); })); }
                catch (Exception e) { Log("batida: " + e.Message); }
                await Task.Delay(60000);
            }
        }

        static async Task Listen()
        {
            string since = "30s"; int back = 2000;
            while (true)
            {
                try
                {
                    using var req = new HttpRequestMessage(HttpMethod.Get, Relay + "/" + Cmd + "/json?since=" + Uri.EscapeDataString(since));
                    using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
                    res.EnsureSuccessStatusCode(); back = 2000;
                    using var rd = new StreamReader(await res.Content.ReadAsStreamAsync());
                    string line;
                    while ((line = await rd.ReadLineAsync()) != null)
                    {
                        if (line.Trim().Length == 0) continue;
                        try
                        {
                            var ev = JsonDocument.Parse(line).RootElement;
                            if (ev.GetProperty("event").GetString() != "message") continue;
                            since = ev.GetProperty("id").GetString();
                            if (ev.TryGetProperty("attachment", out var att) && att.TryGetProperty("url", out var au))
                            { var bytes = await Http.GetByteArrayAsync(au.GetString()); _ = HandleBytes(bytes); } // ordem grande (arquivo do celular)
                            else _ = Handle(ev.GetProperty("message").GetString());
                        }
                        catch (Exception e) { Log("msg: " + e.Message); }
                    }
                }
                catch (Exception e) { Log("conexão: " + e.Message); }
                await Task.Delay(back); back = Math.Min(60000, back * 2);
            }
        }

        // ---------- 🖥️ APP NO PC: as telas ficam dentro do .exe e são servidas só pra este computador (127.0.0.1) ----------
        const int PORTA = 47821; // fixa: é nela que o navegador guarda o código do app
        static string Tipo(string n) => n.EndsWith(".html") ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8";
        static byte[] Recurso(string nome) { using var r = typeof(Program).Assembly.GetManifestResourceStream("www/" + nome); if (r == null) return null; using var m = new MemoryStream(); r.CopyTo(m); return m.ToArray(); }
        static bool Servir()
        {
            var l = new TcpListener(IPAddress.Loopback, PORTA);
            try { l.Start(); } catch (Exception e) { Log("app: porta ocupada " + e.Message); return false; }
            var t = new Thread(() => { while (true) { TcpClient c; try { c = l.AcceptTcpClient(); } catch { Thread.Sleep(200); continue; } ThreadPool.QueueUserWorkItem(_ => Atende(c)); } }) { IsBackground = true };
            t.Start(); return true;
        }
        static void Atende(TcpClient c)
        {
            try
            {
                using (c)
                {
                    c.ReceiveTimeout = c.SendTimeout = 5000; using var s = c.GetStream(); using var rd = new StreamReader(s, Encoding.ASCII, false, 4096, true);
                    var linha = rd.ReadLine() ?? ""; string h, host = ""; int n = 0;
                    while (!string.IsNullOrEmpty(h = rd.ReadLine()) && n++ < 100) if (h.StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) host = h.Substring(5).Trim();
                    var p = linha.Split(' '); var nome = p.Length > 1 ? p[1].Split('?')[0].TrimStart('/') : ""; if (nome == "") nome = "index.html";
                    byte[] b = null; string st = "404 Not Found";
                    if (p[0] != "GET" || host != "127.0.0.1:" + PORTA) st = "403 Forbidden"; else { b = Recurso(nome); if (b != null) st = "200 OK"; }
                    b ??= Encoding.UTF8.GetBytes("nada aqui");
                    var cab = "HTTP/1.1 " + st + "\r\nContent-Type: " + (st[0] == '2' ? Tipo(nome) : "text/plain") + "\r\nContent-Length: " + b.Length + "\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nConnection: close\r\n\r\n";
                    s.Write(Encoding.ASCII.GetBytes(cab)); s.Write(b); s.Flush();
                }
            }
            catch { }
        }
        static string Navegador()
        {
            foreach (var b in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData })
                foreach (var r in new[] { "Microsoft\\Edge\\Application\\msedge.exe", "Google\\Chrome\\Application\\chrome.exe" })
                { var f = Path.Combine(Environment.GetFolderPath(b), r); if (File.Exists(f)) return f; }
            return null;
        }
        static void AbrirJanela()
        {
            var url = "http://127.0.0.1:" + PORTA + "/"; var nav = Navegador();
            try
            {
                if (nav == null) { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); return; }
                var psi = new ProcessStartInfo(nav) { UseShellExecute = false };
                foreach (var a in new[] { "--app=" + url, "--user-data-dir=" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DarkPC", "janela"), "--no-first-run", "--no-default-browser-check", "--window-size=1180,800" }) psi.ArgumentList.Add(a);
                Process.Start(psi);
            }
            catch (Exception e) { Log("janela: " + e.Message); }
        }
        // ícone perto do relógio: clique abre o app, botão direito mostra o menu. Ctrl+Alt+D abre de qualquer lugar.
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct NOTIFYICON { public int cbSize; public IntPtr hWnd; public int uID, uFlags, uCallbackMessage; public IntPtr hIcon; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string szTip; public int dwState, dwStateMask; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string szInfo; public int uVersion; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string szInfoTitle; public int dwInfoFlags; public Guid guidItem; public IntPtr hBalloonIcon; }
        [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern bool Shell_NotifyIconW(int m, ref NOTIFYICON d);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadIconW(IntPtr inst, IntPtr id);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessageW(string s);
        [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint vk);
        [DllImport("user32.dll")] static extern IntPtr CreatePopupMenu();
        [DllImport("user32.dll")] static extern bool DestroyMenu(IntPtr m);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool AppendMenuW(IntPtr m, uint f, IntPtr id, string t);
        [DllImport("user32.dll")] static extern int TrackPopupMenu(IntPtr m, uint f, int x, int y, int r, IntPtr h, IntPtr rc);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
        static WndProcD bandejaRef; static NOTIFYICON icone; static uint barraNova;
        static IntPtr BandejaWnd(IntPtr h, uint m, IntPtr w, IntPtr l)
        {
            if (m == 0x8002) // clique no ícone
            {
                int ev = (int)(l.ToInt64() & 0xFFFF);
                if (ev == 0x0202) AbrirJanela();
                else if (ev == 0x0205)
                {
                    var mn = CreatePopupMenu(); AppendMenuW(mn, 0, new IntPtr(1), "Abrir o Dark\tCtrl+Alt+D"); AppendMenuW(mn, 0, new IntPtr(2), "Arquivos recebidos do celular"); AppendMenuW(mn, 0x800, IntPtr.Zero, null); AppendMenuW(mn, 0, new IntPtr(3), "Sair");
                    GetCursorPos(out var pt); SetForegroundWindow(h); int r = TrackPopupMenu(mn, 0x100 | 0x20, pt.x, pt.y, 0, h, IntPtr.Zero); DestroyMenu(mn);
                    if (r == 1) AbrirJanela();
                    if (r == 2) { Directory.CreateDirectory(PastaRecebidos); Process.Start(new ProcessStartInfo(PastaRecebidos) { UseShellExecute = true }); }
                    if (r == 3) { Shell_NotifyIconW(2, ref icone); Environment.Exit(0); }
                }
                return IntPtr.Zero;
            }
            if (m == 0x0312) { AbrirJanela(); return IntPtr.Zero; } // Ctrl+Alt+D
            if (barraNova != 0 && m == barraNova) { Shell_NotifyIconW(0, ref icone); return IntPtr.Zero; } // o Explorer reiniciou: põe o ícone de volta
            return DefWindowProcW(h, m, w, l);
        }
        static volatile bool bandejaOk;
        static void Bandeja()
        {
            var t = new Thread(() =>
            {
                try
                {
                    bandejaRef = BandejaWnd; var inst = GetModuleHandleW(null);
                    var wc = new WNDCLASSEX { cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(), lpfnWndProc = Marshal.GetFunctionPointerForDelegate(bandejaRef), hInstance = inst, lpszClassName = "DarkBandeja" };
                    RegisterClassExW(ref wc); barraNova = RegisterWindowMessageW("TaskbarCreated");
                    var h = CreateWindowExW(0, "DarkBandeja", "Dark", 0, 0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, inst, IntPtr.Zero);
                    icone = new NOTIFYICON { cbSize = Marshal.SizeOf<NOTIFYICON>(), hWnd = h, uID = 1, uFlags = 1 | 2 | 4, uCallbackMessage = 0x8002, hIcon = LoadIconW(inst, new IntPtr(32512)), szTip = "Dark (clique pra abrir)" };
                    bandejaOk = h != IntPtr.Zero && icone.hIcon != IntPtr.Zero; Shell_NotifyIconW(0, ref icone);
                    if (!RegisterHotKey(h, 1, 0x4000 | 1 | 2, 0x44)) Log("Ctrl+Alt+D já é usado por outro programa");
                    while (GetMessageW(out var msg, IntPtr.Zero, 0, 0) > 0) { TranslateMessage(ref msg); DispatchMessageW(ref msg); }
                }
                catch (Exception e) { Log("bandeja: " + e.Message); }
            }) { IsBackground = true };
            t.SetApartmentState(ApartmentState.STA); t.Start();
        }
        static void Atalhos(string exe)
        {
            var q = exe.Replace("'", "''");
            PS("$w=New-Object -ComObject WScript.Shell; foreach($d in @([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs'))){$s=$w.CreateShortcut((Join-Path $d 'Dark.lnk'));$s.TargetPath='" + q + "';$s.IconLocation='" + q + ",0';$s.Description='App do Dark';$s.Save()}", 15000);
        }

        // ---------- instalar (copia pra AppData e inicia com o Windows) ----------
        static void Install(bool fundo, bool temCodigo)
        {
            Directory.CreateDirectory(Dir);
            var target = Path.Combine(Dir, "DarkPC.exe");
            var me = Environment.ProcessPath;
            if (!string.Equals(Path.GetFullPath(me), Path.GetFullPath(target), StringComparison.OrdinalIgnoreCase))
            {
                foreach (var p in Process.GetProcessesByName("DarkPC")) if (p.Id != Environment.ProcessId) { try { p.Kill(); p.WaitForExit(3000); } catch { } }
                for (int i = 0; ; i++) try { File.Copy(me, target, true); break; } catch (IOException) when (i < 10) { Thread.Sleep(500); }
                Atalhos(target);
            }
            using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run")) if (temCodigo) k.SetValue("DarkPC", "\"" + target + "\" --fundo");
            if (!string.Equals(Path.GetFullPath(me), Path.GetFullPath(target), StringComparison.OrdinalIgnoreCase))
            {
                Process.Start(new ProcessStartInfo(target, fundo ? "--fundo" : "") { UseShellExecute = true });
                Environment.Exit(0);
            }
        }

        // ---------- teste do GitHub: confere a criptografia contra o bot ----------
        static int SelfTest(string[] a)
        {
            if (!LoadCode(File.ReadAllText(a[1]).Trim())) { File.WriteAllText(a[3], "codigo-invalido"); return 1; }
            var m = JsonDocument.Parse(Open(Unb64u(File.ReadAllText(a[2]).Trim()), Cmd)).RootElement;
            var reply = Json(j => { j.WriteString("id", m.GetProperty("id").GetString()); j.WriteBoolean("ok", true); j.WriteString("op", m.GetProperty("op").GetString()); j.WriteString("mac", Mac()); });
            File.WriteAllText(a[3], Res + "\n" + B64u(Seal(Encoding.UTF8.GetBytes(reply), Res)));
            return 0;
        }

        // ---------- teste do GitHub: roda as funções novas de verdade no Windows ----------
        static int TesteFuncoes(string saida)
        {
            var sb = new StringBuilder(); int falhas = 0;
            void T(string nome, Func<string> f) { try { var r = f(); sb.AppendLine("OK " + nome + " " + (r.Length > 300 ? r.Substring(0, 300) + "..." : r)); } catch (Exception e) { falhas++; sb.AppendLine("FALHOU " + nome + " " + e.Message); } }
            T("monitor", () => { var j = Json(w => Monitor(w)); var d = JsonDocument.Parse(j).RootElement; if (d.GetProperty("cpu").GetDouble() < 0 || d.GetProperty("ramTotalGB").GetDouble() <= 0 || d.GetProperty("top").GetArrayLength() == 0) throw new Exception(j); return j; });
            T("listar", () => { var j = Json(w => Listar("recebidos", w)); if (!JsonDocument.Parse(j).RootElement.TryGetProperty("itens", out _)) throw new Exception(j); return j; });
            T("seguro", () => { try { Seguro("C:\\Windows\\System32"); } catch { return "bloqueou System32"; } throw new Exception("deixou mexer no System32"); });
            T("gravar+pedaco", () => {
                var orig = new byte[1500000]; new Random(7).NextBytes(orig); int total = (orig.Length + PEDACO - 1) / PEDACO;
                for (int i = 0; i < total; i++) { var parte = orig.Skip(i * PEDACO).Take(PEDACO).ToArray(); var ex = JsonDocument.Parse("{\"nome\":\"..\\\\..\\\\teste_dark.bin\",\"i\":" + i + ",\"total\":" + total + ",\"b64\":\"" + Convert.ToBase64String(parte) + "\"}").RootElement; Json(w => Gravar(ex, w)); }
                var arq = Path.Combine(PastaRecebidos, "teste_dark.bin"); if (!File.Exists(arq)) throw new Exception("não gravou na pasta Dark (nome com ..\\ tem que ficar preso lá)");
                var volta = new List<byte>(); for (int i = 0; i < total; i++) { var j = JsonDocument.Parse(Json(w => Pedaco("{\"p\":\"" + JsonEncodedText.Encode(arq) + "\",\"i\":" + i + "}", w))).RootElement; volta.AddRange(Convert.FromBase64String(j.GetProperty("b64").GetString())); }
                File.Delete(arq); if (!volta.SequenceEqual(orig)) throw new Exception("arquivo voltou diferente"); return total + " pedaços, igual";
            });
            T("app no PC", () => {
                if (!Servir()) throw new Exception("não abriu a porta");
                string Pede(string cam, string host = null) { using var r = new HttpRequestMessage(HttpMethod.Get, "http://127.0.0.1:" + PORTA + cam); if (host != null) r.Headers.Host = host; var x = Http.Send(r); using var rd = new StreamReader(x.Content.ReadAsStream()); return (int)x.StatusCode + " " + rd.ReadToEnd(); }
                if (!Pede("/").Contains("App do Dark")) throw new Exception("index"); if (!Pede("/app.js").StartsWith("200 ")) throw new Exception("app.js"); if (!Pede("/novo.js").Contains("cassino")) throw new Exception("novo.js");
                if (!Pede("/../codigo.txt").StartsWith("404")) throw new Exception("arquivo de fora"); if (!Pede("/", "site-do-mal.com").StartsWith("403")) throw new Exception("host estranho"); return "telas ok, " + (Navegador() ?? "sem navegador");
            });
            T("ícone na bandeja", () => { Bandeja(); for (int i = 0; i < 50 && !bandejaOk; i++) Thread.Sleep(100); if (!bandejaOk) throw new Exception("não criou"); return "ok"; });
            T("midia", () => Midia("50").Item2);
            T("tela", () => { var b = Tela(640, 40); return b == null ? "sem print (runner sem tela)" : (b.Length / 1024) + " KB"; });
            File.WriteAllText(saida, sb.ToString());
            return falhas;
        }

        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length >= 4 && args[0] == "--selftest") return SelfTest(args);
            if (args.Length >= 2 && args[0] == "--testefuncoes") return TesteFuncoes(args[1]);
            Directory.CreateDirectory(Dir);
            bool fundo = args.Contains("--fundo"); // ligou junto com o Windows: não abre a janela
            var clip = Clipboard().Trim();
            bool novo = clip.StartsWith("darkpc1.") && LoadCode(clip) && !(File.Exists(ConfigFile) && File.ReadAllText(ConfigFile).Trim() == clip);
            if (novo) File.WriteAllText(ConfigFile, clip);
            bool temCodigo = novo || (File.Exists(ConfigFile) && LoadCode(File.ReadAllText(ConfigFile))); // sem código o app abre igual; só o controle do PC fica desligado
            try { Install(fundo, temCodigo); } catch (Exception e) { Log("instalar: " + e.Message); }
            if (novo) foreach (var p in Process.GetProcessesByName("DarkPC")) if (p.Id != Environment.ProcessId) { try { p.Kill(); p.WaitForExit(3000); } catch { } } // troca o que tava rodando com o código velho
            bool criado;
            using var mutex = new Mutex(true, "DarkPC_unico", out criado);
            if (!criado) { if (!fundo) AbrirJanela(); return 0; }
            Servir(); Bandeja();
            if (!fundo) AbrirJanela();
            if (!temCodigo) { Log("app aberto sem controle do PC"); Thread.Sleep(Timeout.Infinite); }
            Log("ligado: " + Environment.MachineName + " " + Mac());
            Task.WaitAll(Heartbeat(), Listen(), Vigia());
            return 0;
        }
    }
}
