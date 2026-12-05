// DarkPC — deixa o Dark desligar / reiniciar / suspender / bloquear este PC.
// Escuta as ordens pela ponte criptografada (ntfy.sh + AES-256-GCM, mesma do app do Dark) e avisa a cada minuto que está ligado
// (com o endereço da placa de rede, pro celular conseguir LIGAR o PC por Wake-on-LAN).
// 1ª vez: copie o código que o Dark mandou no "!pc" e abra o DarkPC.exe — ele se instala e passa a iniciar com o Windows.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.NetworkInformation;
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

        // ---------- ordens ----------
        static (bool ok, string erro, Action depois) Run(string op, string arg, Utf8JsonWriter dados)
        {
            switch (op)
            {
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

        static async Task Handle(string topicMsg)
        {
            JsonElement m;
            try { m = JsonDocument.Parse(Open(Unb64u(topicMsg), Cmd)).RootElement; } catch { return; } // não é pra mim
            var id = m.GetProperty("id").GetString(); var op = m.GetProperty("op").GetString(); var ts = m.GetProperty("ts").GetInt64();
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (Math.Abs(now - ts) > 5 * 60000 || Seen.ContainsKey(id)) return; // velho ou repetido
            Seen[id] = now; foreach (var k in Seen.Where(x => now - x.Value > 600000).Select(x => x.Key).ToList()) Seen.Remove(k);
            var arg = m.TryGetProperty("arg", out var ae) ? ae.GetString() : "";
            (bool ok, string erro, Action depois) r = (false, "erro", null);
            var json = Json(j => {
                j.WriteString("id", id);
                try { r = Run(op, arg, j); } catch (Exception e) { r = (false, e.Message, null); }
                j.WriteBoolean("ok", r.ok); if (r.erro != null) j.WriteString("error", r.erro);
                j.WriteBoolean("travado", travado);
            });
            Log("ordem: " + op + " " + arg + (r.ok ? " ok" : " erro " + r.erro));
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
                            await Handle(ev.GetProperty("message").GetString());
                        }
                        catch (Exception e) { Log("msg: " + e.Message); }
                    }
                }
                catch (Exception e) { Log("conexão: " + e.Message); }
                await Task.Delay(back); back = Math.Min(60000, back * 2);
            }
        }

        // ---------- instalar (copia pra AppData e inicia com o Windows) ----------
        static void Install()
        {
            Directory.CreateDirectory(Dir);
            var target = Path.Combine(Dir, "DarkPC.exe");
            var me = Environment.ProcessPath;
            if (!string.Equals(Path.GetFullPath(me), Path.GetFullPath(target), StringComparison.OrdinalIgnoreCase))
            {
                foreach (var p in Process.GetProcessesByName("DarkPC")) if (p.Id != Environment.ProcessId) { try { p.Kill(); p.WaitForExit(3000); } catch { } }
                File.Copy(me, target, true);
            }
            using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run")) k.SetValue("DarkPC", "\"" + target + "\"");
            if (!string.Equals(Path.GetFullPath(me), Path.GetFullPath(target), StringComparison.OrdinalIgnoreCase))
            {
                Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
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

        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length >= 4 && args[0] == "--selftest") return SelfTest(args);
            Directory.CreateDirectory(Dir);
            var clip = Clipboard().Trim();
            bool novo = clip.StartsWith("darkpc1.") && LoadCode(clip);
            if (novo) File.WriteAllText(ConfigFile, clip);
            else if (!File.Exists(ConfigFile) || !LoadCode(File.ReadAllText(ConfigFile)))
            {
                Msg("Copia o código que o Dark te mandou no privado (manda !pc pra ele) e abre o DarkPC de novo.");
                return 1;
            }
            try { Install(); } catch (Exception e) { Log("instalar: " + e.Message); }
            bool criado;
            using var mutex = new Mutex(true, "DarkPC_unico", out criado);
            if (!criado) { if (novo) Msg("DarkPC atualizado com o código novo. Reinicie o PC (ou feche o DarkPC no Gerenciador de Tarefas e abra de novo)."); return 0; }
            if (novo) Msg("✅ DarkPC instalado!\n\nAgora o Dark consegue desligar, reiniciar, suspender e bloquear este PC.\nEle fica rodando escondido e liga junto com o Windows.\n\nTesta no Discord: \"dark o pc tá ligado?\"");
            Log("ligado: " + Environment.MachineName + " " + Mac());
            Task.WaitAll(Heartbeat(), Listen());
            return 0;
        }
    }
}
