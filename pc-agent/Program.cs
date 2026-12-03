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
            var body = B64u(Seal(Encoding.UTF8.GetBytes(json), Res));
            using var c = new CancellationTokenSource(15000);
            await Http.PostAsync(Relay + "/" + Res, new StringContent(body), c.Token);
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

        // ---------- ordens ----------
        static (bool ok, string erro, Action depois) Run(string op)
        {
            switch (op)
            {
                case "desligar": return (true, null, () => Process.Start(new ProcessStartInfo("shutdown", "/s /t 30 /c \"Dark: desligando o PC em 30 segundos\"") { CreateNoWindow = true, UseShellExecute = false }));
                case "reiniciar": return (true, null, () => Process.Start(new ProcessStartInfo("shutdown", "/r /t 30 /c \"Dark: reiniciando o PC em 30 segundos\"") { CreateNoWindow = true, UseShellExecute = false }));
                case "cancelar": return (true, null, () => Process.Start(new ProcessStartInfo("shutdown", "/a") { CreateNoWindow = true, UseShellExecute = false }));
                case "bloquear": return (true, null, () => LockWorkStation());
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
            var r = Run(op);
            Log("ordem: " + op + (r.ok ? " ok" : " erro " + r.erro));
            await Publish(Json(j => { j.WriteString("id", id); j.WriteBoolean("ok", r.ok); if (r.erro != null) j.WriteString("error", r.erro); })).ContinueWith(_ => { });
            try { r.depois?.Invoke(); } catch (Exception e) { Log("falhou: " + e.Message); }
        }

        static async Task Heartbeat()
        {
            while (true)
            {
                try { await Publish(Json(j => { j.WriteBoolean("hb", true); j.WriteString("nome", Environment.MachineName); j.WriteString("mac", Mac()); })); }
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
