using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace JusticeKingHotkey
{
    internal sealed class HotkeyWindow : NativeWindow, IDisposable
    {
        private const int WM_HOTKEY = 0x0312;
        private const int HOTKEY_ID = 0x4A4B; // "JK"
        private const uint MOD_CONTROL = 0x0002;
        private const uint MOD_NOREPEAT = 0x4000;
        private const uint VK_J = 0x4A;

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        private readonly string _projectRoot;
        private readonly string _logPath;
        private long _lastTriggerMs;
        public bool Registered { get; private set; }

        public HotkeyWindow(string projectRoot)
        {
            _projectRoot = projectRoot;
            _logPath = Path.Combine(projectRoot, "tmp", "hotkey.log");

            CreateHandle(new CreateParams());
            Registered = RegisterHotKey(Handle, HOTKEY_ID, MOD_CONTROL | MOD_NOREPEAT, VK_J);
            if (!Registered)
            {
                int err = Marshal.GetLastWin32Error();
                Log("Gagal RegisterHotKey Ctrl+J (Win32 error " + err + "). Mungkin sedang dipakai aplikasi lain.");
            }
            else
            {
                Log("Global hotkey Ctrl+J aktif. Root: " + _projectRoot);
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == HOTKEY_ID)
            {
                OnHotkeyPressed();
            }
            base.WndProc(ref m);
        }

        private void OnHotkeyPressed()
        {
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (nowMs - _lastTriggerMs < 500) return;
            _lastTriggerMs = nowMs;

            ThreadPool.QueueUserWorkItem(_ => ActivateOrLaunch());
        }

        private void ActivateOrLaunch()
        {
            try
            {
                if (IsServerRunning())
                {
                    if (PostActivate())
                    {
                        Log("Justice King sudah aktif -> /api/activate terkirim.");
                        return;
                    }
                }

                LaunchJusticeKing();
            }
            catch (Exception ex)
            {
                Log("Error saat aktivasi: " + ex.Message);
            }
        }

        private static bool IsServerRunning()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:3741/api/status");
                req.Method = "GET";
                req.Timeout = 350;
                req.ReadWriteTimeout = 350;
                req.Proxy = null;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool PostActivate()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:3741/api/activate");
                req.Method = "POST";
                req.ContentType = "application/json";
                req.ContentLength = 0;
                req.Timeout = 600;
                req.ReadWriteTimeout = 600;
                req.Proxy = null;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private void LaunchJusticeKing()
        {
            string electronExe = Path.Combine(_projectRoot, "node_modules", "electron", "dist", "electron.exe");
            if (File.Exists(electronExe))
            {
                var psi = new ProcessStartInfo
                {
                    FileName = electronExe,
                    Arguments = ".",
                    WorkingDirectory = _projectRoot,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                Process.Start(psi);
                Log("Menjalankan Justice King via electron.exe.");
                return;
            }

            string batPath = Path.Combine(_projectRoot, "JALANKAN_ASISTEN.bat");
            if (File.Exists(batPath))
            {
                var psi = new ProcessStartInfo
                {
                    FileName = batPath,
                    WorkingDirectory = _projectRoot,
                    UseShellExecute = true,
                    WindowStyle = ProcessWindowStyle.Minimized
                };
                Process.Start(psi);
                Log("Fallback: menjalankan JALANKAN_ASISTEN.bat.");
                return;
            }

            Log("ERROR: electron.exe maupun JALANKAN_ASISTEN.bat tidak ditemukan di " + _projectRoot);
        }

        private void Log(string msg)
        {
            try
            {
                string dir = Path.GetDirectoryName(_logPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + msg + Environment.NewLine;
                File.AppendAllText(_logPath, line);
            }
            catch
            {
                // Abaikan gagal tulis log agar daemon tetap berjalan
            }
        }

        public void Dispose()
        {
            if (Registered && Handle != IntPtr.Zero)
            {
                try { UnregisterHotKey(Handle, HOTKEY_ID); } catch { }
                Registered = false;
            }
            DestroyHandle();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            bool createdNew;
            using (var mutex = new Mutex(true, "Local\\JusticeKingGlobalHotkey", out createdNew))
            {
                if (!createdNew) return;

                string exeDir = AppDomain.CurrentDomain.BaseDirectory;
                string projectRoot = Path.GetFullPath(Path.Combine(exeDir, "..", ".."));

                using (var window = new HotkeyWindow(projectRoot))
                {
                    if (!window.Registered)
                    {
                        return;
                    }
                    Application.Run();
                }
            }
        }
    }
}
