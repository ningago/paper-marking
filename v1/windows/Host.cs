using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// Only these fields from the local process can reach the dashboard.
// stderr, user details, credentials and raw protocol data are never logged.
internal sealed class Notice {
    public string @event { get; set; }
    public string reason { get; set; }
    public string action { get; set; }
    public int port { get; set; }
    public bool fallback { get; set; }
    public bool lowSpace { get; set; }
    public bool ready { get; set; }
    public bool online { get; set; }
    public int active { get; set; }
    public string setup { get; set; }
    public long expires { get; set; }
}

internal sealed class Host {
    public static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    public static readonly string Backups = Path.Combine(Root, "data", "backups");
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    StreamWriter writer;

    public static string CheckFiles() {
        using (var manifest = Assembly.GetExecutingAssembly().GetManifestResourceStream("bundle"))
        using (var reader = new StreamReader(manifest, Utf8))
        using (var sha = SHA256.Create()) {
            string line;
            while ((line = reader.ReadLine()) != null) {
                string name = line.Substring(65), file = Path.Combine(Root, name);
                if (!File.Exists(file)) return "缺少 " + name;
                using (var input = File.OpenRead(file)) {
                    string actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
                    if (!String.Equals(actual, line.Substring(0, 64), StringComparison.OrdinalIgnoreCase))
                        return "文件与发布版本不符：" + name;
                }
            }
        }
        return null;
    }

    public void Send(object command) {
        if (writer == null) throw new IOException();
        writer.WriteLine(Json.Serialize(command));
    }

    // Run on the UI synchronization context. Closing the pipe requests graceful shutdown.
    public async Task Run(object first, Action<Notice> receive) {
        var options = new ProcessStartInfo {
            FileName = Path.Combine(Root, "runtime", "node.exe"),
            Arguments = "app/desktop.mjs",
            WorkingDirectory = Root,
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Utf8, StandardErrorEncoding = Utf8
        };
        options.EnvironmentVariables.Remove("NODE_OPTIONS");
        options.EnvironmentVariables.Remove("NODE_PATH");
        using (var process = Process.Start(options)) {
            process.BeginErrorReadLine();
            try {
                writer = new StreamWriter(process.StandardInput.BaseStream, Utf8) { AutoFlush = true };
                Send(first);
                string line;
                while ((line = await process.StandardOutput.ReadLineAsync()) != null) {
                    if (line.Length > 4096 || !line.StartsWith("{")) continue;
                    receive(Json.Deserialize<Notice>(line));
                }
            } finally { Disconnect(); }
            await Task.Run(() => process.WaitForExit());
        }
    }

    public void Disconnect() {
        try { if (writer != null) writer.Dispose(); } catch (IOException) {}
        writer = null;
    }
}
