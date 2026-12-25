using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Forms;

public static class JusticeNativeEngine {
  // Tag "JUST" agar hook bisa membedakan input agen vs input user asli
  private const ulong OUR_TAG = 0x4A555354UL;
  private const int INPUT_MOUSE = 0;
  private const int INPUT_KEYBOARD = 1;
  private const uint MOUSEEVENTF_MOVE = 0x0001;
  private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  private const uint MOUSEEVENTF_LEFTUP = 0x0004;
  private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  private const uint MOUSEEVENTF_WHEEL = 0x0800;
  private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
  private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
  private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const uint KEYEVENTF_UNICODE = 0x0004;
  private const uint WM_CLOSE = 0x0010;
  private const int SW_RESTORE = 9;
  private const int SW_MINIMIZE = 6;
  private const int SW_MAXIMIZE = 3;
  private const int SM_XVIRTUALSCREEN = 76;
  private const int SM_YVIRTUALSCREEN = 77;
  private const int SM_CXVIRTUALSCREEN = 78;
  private const int SM_CYVIRTUALSCREEN = 79;
  private const int WH_KEYBOARD_LL = 13;
  private const int WH_MOUSE_LL = 14;
  private const int WM_KEYDOWN = 0x0100;
  private const int WM_SYSKEYDOWN = 0x0104;
  private const int WM_LBUTTONDOWN = 0x0201;
  private const int WM_RBUTTONDOWN = 0x0204;
  private const int WM_MBUTTONDOWN = 0x0207;
  private const int WM_MOUSEWHEEL = 0x020A;
  private const int WM_QUIT = 0x0012;
  private const int VK_ESCAPE = 0x1B;
  private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X, Y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct INPUTUNION {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public INPUTUNION u;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KBDLLHOOKSTRUCT {
    public uint vkCode;
    public uint scanCode;
    public uint flags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MSLLHOOKSTRUCT {
    public POINT pt;
    public uint mouseData;
    public uint flags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct MONITORINFOEXW {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
    public string szDevice;
  }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);
  public delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] private static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] private static extern uint MapVirtualKeyW(uint uCode, uint uMapType);
  [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hWnd, int dwAttribute, out int pvAttribute, int cbAttribute);
  private const int DWMWA_CLOAKED = 14;
  private static bool IsCloaked(IntPtr h) {
    try {
      int cloaked = 0;
      return DwmGetWindowAttribute(h, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0;
    } catch { return false; }
  }
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] private static extern bool PostMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpfn, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFOEXW lpmi);
  [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
  [DllImport("user32.dll", SetLastError = true)] private static extern bool SetThreadDesktop(IntPtr hDesktop);
  [DllImport("user32.dll", SetLastError = true)] private static extern bool CloseDesktop(IntPtr hDesktop);
  [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookExW(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);
  [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hhk);
  [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool PostThreadMessageW(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandleW(string lpModuleName);
  [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);
  [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr hObject);

  private static readonly object StdoutLock = new object();
  private static readonly object HeldLock = new object();
  private static readonly object MeterLock = new object();
  private static readonly HashSet<ushort> HeldVks = new HashSet<ushort>();
  private static readonly HashSet<int> ExtendedVks = new HashSet<int>(new int[] {
    0x2D, 0x2E, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0x90, 0x2C, 0x91, 0x5B, 0x5C, 0xA3, 0xA5
  });
  private static readonly Dictionary<string, ushort> VkMap = BuildVkMap();
  private static readonly Stopwatch Clock = Stopwatch.StartNew();

  // Persistent STA command worker (menghindari spawn Thread baru per perintah!)
  private static readonly object CmdQueueLock = new object();
  private static readonly Queue<string> CmdQueue = new Queue<string>();
  private static readonly AutoResetEvent CmdSignal = new AutoResetEvent(false);
  private static Thread _cmdThread = null;
  private static volatile bool _stopping = false;

  // Background OCR job queue (non-blocking terhadap perintah cepat & UI!)
  private static readonly object OcrQueueLock = new object();
  private static readonly Queue<object[]> OcrQueue = new Queue<object[]>();
  private static readonly AutoResetEvent OcrSignal = new AutoResetEvent(false);

  private static Thread _hookThread = null;
  private static uint _hookThreadId = 0;
  private static IntPtr _kbHook = IntPtr.Zero;
  private static IntPtr _msHook = IntPtr.Zero;
  private static LowLevelHookProc _kbProc = null;
  private static LowLevelHookProc _msProc = null;
  private static long _lastEscMs = -10000;
  private static long _lastMouseEvtMs = 0;
  private static volatile bool _agentActing = false;
  private static volatile bool _hooksRunning = false;

  private static Dictionary<string, ushort> BuildVkMap() {
    var m = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase);
    for (char c = 'a'; c <= 'z'; c++) m[c.ToString()] = (ushort)char.ToUpper(c);
    for (char c = '0'; c <= '9'; c++) m[c.ToString()] = (ushort)c;
    m["="] = 0xBB; m["+"] = 0xBB; m["-"] = 0xBD; m["["] = 0xDB; m["]"] = 0xDD;
    m["'"] = 0xDE; m[";"] = 0xBA; m["\\"] = 0xDC; m[","] = 0xBC; m["/"] = 0xBF;
    m["."] = 0xBE; m["`"] = 0xC0;
    m["return"] = 0x0D; m["enter"] = 0x0D; m["tab"] = 0x09; m["space"] = 0x20;
    m["backspace"] = 0x08; m["delete"] = 0x2E; m["del"] = 0x2E;
    m["escape"] = 0x1B; m["esc"] = 0x1B;
    m["home"] = 0x24; m["end"] = 0x23; m["pageup"] = 0x21; m["pagedown"] = 0x22;
    m["left"] = 0x25; m["up"] = 0x26; m["right"] = 0x27; m["down"] = 0x28;
    m["win"] = 0x5B; m["cmd"] = 0x5B; m["meta"] = 0x5B;
    m["shift"] = 0xA0; m["alt"] = 0xA4; m["option"] = 0xA4;
    m["ctrl"] = 0xA2; m["control"] = 0xA2;
    m["f1"] = 0x70; m["f2"] = 0x71; m["f3"] = 0x72; m["f4"] = 0x73;
    m["f5"] = 0x74; m["f6"] = 0x75; m["f7"] = 0x76; m["f8"] = 0x77;
    m["f9"] = 0x78; m["f10"] = 0x79; m["f11"] = 0x7A; m["f12"] = 0x7B;
    return m;
  }

  public static void InitWorkers() {
    SetProcessDPIAware();
    lock (CmdQueueLock) {
      if (_cmdThread != null && _cmdThread.IsAlive) return;
      _stopping = false;
      _cmdThread = new Thread(() => {
        SetProcessDPIAware();
        while (true) {
          string line = null;
          lock (CmdQueueLock) {
            if (CmdQueue.Count > 0) line = CmdQueue.Dequeue();
            else if (_stopping) break;
          }
          if (line == null) {
            CmdSignal.WaitOne(200);
            continue;
          }
          string outLine = ProcessCommandLine(line);
          if (outLine != null) EmitLine(outLine);
        }
      });
      _cmdThread.IsBackground = true;
      _cmdThread.SetApartmentState(ApartmentState.STA);
      _cmdThread.Start();
    }
  }

  public static void StopWorkers() {
    _stopping = true;
    StopHooks();
    try { CmdSignal.Set(); } catch {}
    try { OcrSignal.Set(); } catch {}
  }

  public static void EnqueueOcr(string id, int rx, int ry, int rw, int rh) {
    lock (OcrQueueLock) {
      OcrQueue.Enqueue(new object[] { id, rx, ry, rw, rh });
    }
    OcrSignal.Set();
  }

  public static object[] DequeueOcrJob() {
    while (true) {
      lock (OcrQueueLock) {
        if (OcrQueue.Count > 0) return OcrQueue.Dequeue();
        if (_stopping) return null;
      }
      OcrSignal.WaitOne(200);
    }
  }

  public static void EmitResult(string id, string json) {
    EmitLine("__RES__\t" + id + "\t" + json);
  }

  public static void DispatchAsync(string line) {
    if (string.IsNullOrEmpty(line)) return;
    int firstTab = line.IndexOf('\t');
    if (firstTab <= 0) return;
    int secondTab = line.IndexOf('\t', firstTab + 1);
    string cmd = secondTab > 0 ? line.Substring(firstTab + 1, secondTab - firstTab - 1) : line.Substring(firstTab + 1);

    // Jalur cepat non-blocking: tidak pernah macet di belakang OCR / snapshot_uia / capture_screen!
    if (cmd == "ping" || cmd == "speaker_peak" || cmd == "displays" || cmd == "foreground" || cmd == "release_all" || cmd == "stop_hooks") {
      ThreadPool.QueueUserWorkItem(_ => {
        string outLine = ProcessCommandLine(line);
        if (outLine != null) EmitLine(outLine);
      });
      return;
    }

    InitWorkers();
    lock (CmdQueueLock) {
      CmdQueue.Enqueue(line);
    }
    CmdSignal.Set();
  }

  private static void EmitLine(string line) {
    lock (StdoutLock) {
      Console.WriteLine(line);
      Console.Out.Flush();
    }
  }

  private static void EmitEvent(string json) {
    EmitLine("__EVT__\t" + json);
  }

  public static string EscJson(string s) {
    return Esc(s);
  }

  private static string Esc(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    StringBuilder sb = new StringBuilder(s.Length + 8);
    for (int i = 0; i < s.Length; i++) {
      char c = s[i];
      if (c == '\\') sb.Append("\\\\");
      else if (c == '"') sb.Append("\\\"");
      else if (c == '\b') sb.Append("\\b");
      else if (c == '\f') sb.Append("\\f");
      else if (c == '\n') sb.Append("\\n");
      else if (c == '\r') sb.Append("\\r");
      else if (c == '\t') sb.Append("\\t");
      else if (c < ' ') sb.Append("\\u" + ((int)c).ToString("x4"));
      else sb.Append(c);
    }
    return sb.ToString();
  }

  private static string RectJson(int x, int y, int w, int h) {
    int cx = x + (w / 2);
    int cy = y + (h / 2);
    return string.Format("{{\"x\":{0},\"y\":{1},\"w\":{2},\"h\":{3},\"centerX\":{4},\"centerY\":{5}}}", x, y, w, h, cx, cy);
  }

  private static string QueryProcessNameFast(uint pid) {
    if (pid == 0) return "";
    IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (hProc != IntPtr.Zero) {
      try {
        StringBuilder sb = new StringBuilder(260);
        int cap = sb.Capacity;
        if (QueryFullProcessImageNameW(hProc, 0, sb, ref cap) && cap > 0) {
          string full = sb.ToString(0, cap);
          return Path.GetFileNameWithoutExtension(full);
        }
      } catch {
      } finally {
        CloseHandle(hProc);
      }
    }
    try {
      using (Process p = Process.GetProcessById((int)pid)) {
        return p.ProcessName;
      }
    } catch {
      return "";
    }
  }

  private static void GetWinMeta(IntPtr hwnd, out string procName, out string title, out RECT rc) {
    procName = "";
    title = "";
    rc = new RECT();
    if (hwnd == IntPtr.Zero) return;
    StringBuilder sb = new StringBuilder(512);
    GetWindowTextW(hwnd, sb, 512);
    title = sb.ToString();
    GetWindowRect(hwnd, out rc);
    uint pid = 0;
    GetWindowThreadProcessId(hwnd, out pid);
    if (pid > 0) {
      procName = QueryProcessNameFast(pid);
    }
  }

  // Jalankan langsung di STA worker thread yang sudah persisten (tanpa spawn OS Thread baru tiap call!)
  private static string RunOnInputDesktop(Func<string> work) {
    IntPtr hDesk = IntPtr.Zero;
    try {
      hDesk = OpenInputDesktop(0, false, 0x01FF);
      if (hDesk != IntPtr.Zero) {
        try { SetThreadDesktop(hDesk); } catch {}
      }
      return work();
    } catch (Exception ex) {
      return "{\"ok\":false,\"error\":\"" + Esc(ex.Message) + "\"}";
    } finally {
      if (hDesk != IntPtr.Zero) {
        try { CloseDesktop(hDesk); } catch {}
      }
    }
  }

  private static INPUT MouseAbsMove(int x, int y) {
    int left = GetSystemMetrics(SM_XVIRTUALSCREEN);
    int top = GetSystemMetrics(SM_YVIRTUALSCREEN);
    int width = Math.Max(2, GetSystemMetrics(SM_CXVIRTUALSCREEN));
    int height = Math.Max(2, GetSystemMetrics(SM_CYVIRTUALSCREEN));
    int nx = (int)Math.Round(((double)(x - left) * 65535.0) / (width - 1));
    int ny = (int)Math.Round(((double)(y - top) * 65535.0) / (height - 1));
    if (nx < 0) nx = 0; if (nx > 65535) nx = 65535;
    if (ny < 0) ny = 0; if (ny > 65535) ny = 65535;
    INPUT inp = new INPUT();
    inp.type = INPUT_MOUSE;
    inp.u.mi.dx = nx;
    inp.u.mi.dy = ny;
    inp.u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
    inp.u.mi.dwExtraInfo = new UIntPtr(OUR_TAG);
    return inp;
  }

  private static INPUT MouseFlag(uint flag, uint data) {
    INPUT inp = new INPUT();
    inp.type = INPUT_MOUSE;
    inp.u.mi.mouseData = data;
    inp.u.mi.dwFlags = flag;
    inp.u.mi.dwExtraInfo = new UIntPtr(OUR_TAG);
    return inp;
  }

  private static INPUT KeyInput(ushort vk, ushort scan, uint flags) {
    INPUT inp = new INPUT();
    inp.type = INPUT_KEYBOARD;
    inp.u.ki.wVk = vk;
    inp.u.ki.wScan = scan;
    inp.u.ki.dwFlags = flags;
    inp.u.ki.dwExtraInfo = new UIntPtr(OUR_TAG);
    return inp;
  }

  private static bool DispatchInputs(INPUT[] inputs) {
    if (inputs == null || inputs.Length == 0) return true;
    uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    return sent == (uint)inputs.Length;
  }

  private static IntPtr KbHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      int msg = wParam.ToInt32();
      if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
        KBDLLHOOKSTRUCT info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
        bool isOurs = info.dwExtraInfo.ToUInt64() == OUR_TAG;
        if (!isOurs) {
          long now = Clock.ElapsedMilliseconds;
          if (info.vkCode == VK_ESCAPE) {
            if (now - _lastEscMs >= 0 && now - _lastEscMs <= 1000) {
              _lastEscMs = -10000;
              ReleaseAllHeld();
              EmitEvent("{\"type\":\"killswitch\",\"reason\":\"Esc ditekan 2 kali\"}");
            } else {
              _lastEscMs = now;
            }
          } else if (_agentActing) {
            EmitEvent("{\"type\":\"user_input\",\"kind\":\"key_down\",\"vk\":" + info.vkCode + "}");
          }
        }
      }
    }
    return CallNextHookEx(_kbHook, nCode, wParam, lParam);
  }

  private static IntPtr MsHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0 && _agentActing) {
      int msg = wParam.ToInt32();
      if (msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN || msg == WM_MBUTTONDOWN || msg == WM_MOUSEWHEEL) {
        MSLLHOOKSTRUCT info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
        bool isOurs = info.dwExtraInfo.ToUInt64() == OUR_TAG;
        long now = Clock.ElapsedMilliseconds;
        if (!isOurs && (now - _lastMouseEvtMs) > 120) {
          _lastMouseEvtMs = now;
          string kind = msg == WM_MOUSEWHEEL ? "scroll" : "mouse_down";
          EmitEvent("{\"type\":\"user_input\",\"kind\":\"" + kind + "\",\"x\":" + info.pt.X + ",\"y\":" + info.pt.Y + "}");
        }
      }
    }
    return CallNextHookEx(_msHook, nCode, wParam, lParam);
  }

  private static string StartHooks() {
    if (_hooksRunning) return "{\"ok\":true,\"already\":true}";
    ManualResetEventSlim started = new ManualResetEventSlim(false);
    bool hookOk = false;
    _kbProc = new LowLevelHookProc(KbHookCallback);
    _msProc = new LowLevelHookProc(MsHookCallback);
    _hookThread = new Thread(() => {
      _hookThreadId = GetCurrentThreadId();
      IntPtr hMod = GetModuleHandleW(null);
      _kbHook = SetWindowsHookExW(WH_KEYBOARD_LL, _kbProc, hMod, 0);
      _msHook = SetWindowsHookExW(WH_MOUSE_LL, _msProc, hMod, 0);
      hookOk = (_kbHook != IntPtr.Zero || _msHook != IntPtr.Zero);
      _hooksRunning = hookOk;
      started.Set();
      if (hookOk) {
        Application.Run();
      }
      if (_kbHook != IntPtr.Zero) { UnhookWindowsHookEx(_kbHook); _kbHook = IntPtr.Zero; }
      if (_msHook != IntPtr.Zero) { UnhookWindowsHookEx(_msHook); _msHook = IntPtr.Zero; }
      _hooksRunning = false;
    });
    _hookThread.IsBackground = true;
    _hookThread.SetApartmentState(ApartmentState.STA);
    _hookThread.Start();
    started.Wait(2000);
    return string.Format("{{\"ok\":{0},\"kb\":{1},\"ms\":{2}}}",
      hookOk ? "true" : "false",
      _kbHook != IntPtr.Zero ? "true" : "false",
      _msHook != IntPtr.Zero ? "true" : "false");
  }

  private static string StopHooks() {
    if (_hookThreadId != 0) {
      PostThreadMessageW(_hookThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
      _hookThreadId = 0;
    }
    _hooksRunning = false;
    return "{\"ok\":true}";
  }

  private static void ReleaseAllHeld() {
    ushort[] toRelease;
    lock (HeldLock) {
      toRelease = new ushort[HeldVks.Count];
      HeldVks.CopyTo(toRelease);
      HeldVks.Clear();
    }
    if (toRelease.Length == 0) return;
    INPUT[] inputs = new INPUT[toRelease.Length];
    for (int i = 0; i < toRelease.Length; i++) {
      ushort vk = toRelease[i];
      ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
      uint flags = KEYEVENTF_KEYUP | (ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
      inputs[i] = KeyInput(vk, scan, flags);
    }
    DispatchInputs(inputs);
  }

  private static string CmdDisplays() {
    SetProcessDPIAware();
    List<string> items = new List<string>();
    int idx = 0;
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr hMon, IntPtr hdc, ref RECT r, IntPtr d) => {
      MONITORINFOEXW info = new MONITORINFOEXW();
      info.cbSize = Marshal.SizeOf(typeof(MONITORINFOEXW));
      if (GetMonitorInfoW(hMon, ref info)) {
        idx++;
        bool primary = (info.dwFlags & 1) != 0;
        int w = info.rcMonitor.Right - info.rcMonitor.Left;
        int h = info.rcMonitor.Bottom - info.rcMonitor.Top;
        items.Add(string.Format("{{\"id\":{0},\"device\":\"{1}\",\"primary\":{2},\"rect\":{3}}}",
          idx, Esc(info.szDevice), primary ? "true" : "false", RectJson(info.rcMonitor.Left, info.rcMonitor.Top, w, h)));
      }
      return true;
    }, IntPtr.Zero);
    return "{\"ok\":true,\"displays\":[" + string.Join(",", items.ToArray()) + "]}";
  }

  private static string CmdForeground() {
    IntPtr h = GetForegroundWindow();
    string pn, wt; RECT rc;
    GetWinMeta(h, out pn, out wt, out rc);
    return string.Format("{{\"ok\":true,\"hwnd\":{0},\"processName\":\"{1}\",\"windowTitle\":\"{2}\",\"rect\":{3}}}",
      h.ToInt64(), Esc(pn), Esc(wt), RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
  }

  private static string CmdListWindows() {
    return RunOnInputDesktop(() => {
      List<string> list = new List<string>();
      EnumWindows((h, l) => {
        if (!IsWindowVisible(h) || IsCloaked(h)) return true;
        string pn, wt; RECT rc;
        GetWinMeta(h, out pn, out wt, out rc);
        if (string.IsNullOrEmpty(wt)) return true;
        int w = rc.Right - rc.Left;
        int ht = rc.Bottom - rc.Top;
        bool iconic = IsIconic(h);
        if (!iconic && (w < 60 || ht < 40)) return true;
        list.Add(string.Format("{{\"hwnd\":{0},\"processName\":\"{1}\",\"windowTitle\":\"{2}\",\"minimized\":{3},\"rect\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), iconic ? "true" : "false", RectJson(rc.Left, rc.Top, w, ht)));
        return list.Count < 80;
      }, IntPtr.Zero);
      return "{\"ok\":true,\"windows\":[" + string.Join(",", list.ToArray()) + "]}";
    });
  }

  private static IntPtr FindWindowHandle(string procsCsv, string keywordsCsv) {
    string[] procs = string.IsNullOrEmpty(procsCsv) ? new string[0] : procsCsv.Split(',');
    string[] keys = string.IsNullOrEmpty(keywordsCsv) ? new string[0] : keywordsCsv.Split(',');
    bool hasBrowserHostFilter = false;
    for (int i = 0; i < procs.Length; i++) {
      string p = procs[i].Trim();
      if (p.Equals("chrome", StringComparison.OrdinalIgnoreCase) || p.Equals("msedge", StringComparison.OrdinalIgnoreCase) || p.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) {
        hasBrowserHostFilter = true;
        break;
      }
    }
    IntPtr found = IntPtr.Zero;
    IntPtr fallbackBrowserTab = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsCloaked(h)) return true;
      string pn, wt; RECT rc;
      GetWinMeta(h, out pn, out wt, out rc);
      if (string.IsNullOrEmpty(pn) && string.IsNullOrEmpty(wt)) return true;
      int w = rc.Right - rc.Left;
      int ht = rc.Bottom - rc.Top;
      if (!IsIconic(h) && (w < 80 || ht < 60)) return true;
      bool procMatched = false;
      for (int i = 0; i < procs.Length; i++) {
        string p = procs[i].Trim();
        if (p.Length > 0 && string.Equals(pn, p, StringComparison.OrdinalIgnoreCase)) {
          procMatched = true;
          if (p.Equals("explorer", StringComparison.OrdinalIgnoreCase) && (string.IsNullOrEmpty(wt) || ht < 120 || wt.Equals("Program Manager", StringComparison.OrdinalIgnoreCase))) {
            continue;
          }
          if (keys.Length > 0 && (p.Equals("chrome", StringComparison.OrdinalIgnoreCase) || p.Equals("msedge", StringComparison.OrdinalIgnoreCase) || p.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase))) {
            continue;
          }
          found = h;
          return false;
        }
      }
      if (hasBrowserHostFilter && !procMatched) {
        return true;
      }
      for (int i = 0; i < keys.Length; i++) {
        string k = keys[i].Trim();
        if (k.Length > 0 && wt.IndexOf(k, StringComparison.OrdinalIgnoreCase) >= 0) {
          if (hasBrowserHostFilter) {
            string wtClean = wt.Replace("\u200B", "");
            bool isRegularBrowserWin =
              wtClean.IndexOf("Microsoft Edge", StringComparison.OrdinalIgnoreCase) >= 0 ||
              wtClean.IndexOf("Google Chrome", StringComparison.OrdinalIgnoreCase) >= 0 ||
              wtClean.IndexOf("more pages", StringComparison.OrdinalIgnoreCase) >= 0 ||
              wtClean.IndexOf("tab lainnya", StringComparison.OrdinalIgnoreCase) >= 0;
            if (isRegularBrowserWin) {
              if (fallbackBrowserTab == IntPtr.Zero) fallbackBrowserTab = h;
              continue;
            }
          }
          found = h;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found != IntPtr.Zero ? found : fallbackBrowserTab;
  }

  private static string CmdWindowControl(string op, string procsCsv, string keywordsCsv, long explicitHwnd) {
    return RunOnInputDesktop(() => {
      IntPtr h = explicitHwnd > 0 ? new IntPtr(explicitHwnd) : IntPtr.Zero;
      if (h == IntPtr.Zero || !IsWindow(h)) {
        if (!string.IsNullOrEmpty(procsCsv) || !string.IsNullOrEmpty(keywordsCsv)) {
          h = FindWindowHandle(procsCsv, keywordsCsv);
        } else {
          h = GetForegroundWindow();
        }
      }
      if (h == IntPtr.Zero || !IsWindow(h)) {
        return "{\"ok\":false,\"error\":\"Jendela target tidak ditemukan.\"}";
      }
      string pn, wt; RECT rc;
      GetWinMeta(h, out pn, out wt, out rc);
      string action = (op ?? "").ToLowerInvariant();
      if (action == "minimize") {
        ShowWindow(h, SW_MINIMIZE);
        Thread.Sleep(50);
        return string.Format("{{\"ok\":true,\"op\":\"minimize\",\"hwnd\":{0},\"processName\":\"{1}\",\"windowTitle\":\"{2}\",\"verified\":{3},\"rect\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), IsIconic(h) ? "true" : "false", RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      } else if (action == "maximize") {
        ShowWindow(h, SW_MAXIMIZE);
        SetForegroundWindow(h);
        Thread.Sleep(50);
        GetWindowRect(h, out rc);
        bool maxed = IsZoomed(h);
        return string.Format("{{\"ok\":true,\"op\":\"maximize\",\"hwnd\":{0},\"processName\":\"{1}\",\"windowTitle\":\"{2}\",\"verified\":{3},\"rect\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), maxed ? "true" : "false", RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      } else if (action == "focus" || action == "restore") {
        if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
        IntPtr curFg = GetForegroundWindow();
        uint dummyPid = 0;
        uint curTid = curFg != IntPtr.Zero ? GetWindowThreadProcessId(curFg, out dummyPid) : 0;
        uint targetTid = GetWindowThreadProcessId(h, out dummyPid);
        uint myTid = GetCurrentThreadId();
        bool attachedCur = false, attachedTarget = false;
        try {
          if (curTid != 0 && curTid != myTid) attachedCur = AttachThreadInput(myTid, curTid, true);
          if (targetTid != 0 && targetTid != myTid) attachedTarget = AttachThreadInput(myTid, targetTid, true);
          BringWindowToTop(h);
          if (!SetForegroundWindow(h)) {
            keybd_event(0x12, 0, 0, new UIntPtr(OUR_TAG));
            keybd_event(0x12, 0, KEYEVENTF_KEYUP, new UIntPtr(OUR_TAG));
            SetForegroundWindow(h);
          }
        } finally {
          if (attachedTarget) AttachThreadInput(myTid, targetTid, false);
          if (attachedCur) AttachThreadInput(myTid, curTid, false);
        }
        Thread.Sleep(45);
        GetWindowRect(h, out rc);
        bool isFg = (GetForegroundWindow() == h);
        return string.Format("{{\"ok\":true,\"op\":\"focus\",\"hwnd\":{0},\"processName\":\"{1}\",\"windowTitle\":\"{2}\",\"verified\":{3},\"rect\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), isFg ? "true" : "false", RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      } else if (action == "close") {
        PostMessageW(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        Thread.Sleep(160);
        bool stillOpen = IsWindow(h) && IsWindowVisible(h);
        return string.Format("{{\"ok\":true,\"op\":\"close\",\"hwnd\":{0},\"processName\":\"{1}\",\"windowTitle\":\"{2}\",\"verified\":{3},\"rect\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), (!stillOpen) ? "true" : "false", RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      }
      return "{\"ok\":false,\"error\":\"Operasi jendela tidak dikenal: " + Esc(action) + "\"}";
    });
  }

  private static string CmdFindReactionBar(int rx, int ry, int rw, int rh) {
    return RunOnInputDesktop(() => {
      SetProcessDPIAware();
      Rectangle screen = Screen.PrimaryScreen.Bounds;
      Rectangle req = new Rectangle(rx, ry, Math.Max(40, rw), Math.Max(40, rh));
      Rectangle bounds = Rectangle.Intersect(screen, req);
      if (bounds.Width < 120 || bounds.Height < 30) {
        return "{\"ok\":false,\"error\":\"Region terlalu kecil.\"}";
      }
      using (Bitmap bmp = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(bmp)) {
          g.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
        }
        BitmapData bd = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        int stride = bd.Stride;
        byte[] raw = new byte[Math.Abs(stride) * bmp.Height];
        Marshal.Copy(bd.Scan0, raw, 0, raw.Length);
        bmp.UnlockBits(bd);

        int bestY = -1;
        int bestScore = 0;
        int[] rowSat = new int[bmp.Height];
        for (int y = 0; y < bmp.Height; y++) {
          int row = y * stride;
          int cnt = 0;
          for (int x = 0; x < bmp.Width; x += 2) {
            int b = raw[row + x * 3];
            int gr = raw[row + x * 3 + 1];
            int r = raw[row + x * 3 + 2];
            int mx = r > gr ? (r > b ? r : b) : (gr > b ? gr : b);
            int mn = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
            if (mx >= 120 && (mx - mn) >= 65) cnt++;
          }
          rowSat[y] = cnt;
          if (cnt > bestScore) { bestScore = cnt; bestY = y; }
        }
        if (bestY < 0 || bestScore < 10) {
          return "{\"ok\":false,\"error\":\"Bar reaksi tidak ditemukan.\"}";
        }

        int y0 = Math.Max(0, bestY - 26);
        int y1 = Math.Min(bmp.Height - 1, bestY + 26);
        long sumYW = 0, sumW = 0;
        for (int y = y0; y <= y1; y++) {
          if (rowSat[y] >= Math.Max(4, bestScore / 3)) {
            sumYW += (long)y * rowSat[y];
            sumW += rowSat[y];
          }
        }
        int barCenterRelY = sumW > 0 ? (int)(sumYW / sumW) : bestY;
        int by0 = Math.Max(0, barCenterRelY - 20);
        int by1 = Math.Min(bmp.Height - 1, barCenterRelY + 20);

        List<int> satCols = new List<int>();
        for (int x = 0; x < bmp.Width; x += 2) {
          int hits = 0;
          for (int y = by0; y <= by1; y += 2) {
            int idx = y * stride + x * 3;
            int b = raw[idx];
            int gr = raw[idx + 1];
            int r = raw[idx + 2];
            int mx = r > gr ? (r > b ? r : b) : (gr > b ? gr : b);
            int mn = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
            if (mx >= 120 && (mx - mn) >= 65) hits++;
          }
          if (hits >= 2) satCols.Add(x);
        }

        List<int> centers = new List<int>();
        int cs = -1, ce = -1;
        for (int i = 0; i < satCols.Count; i++) {
          int x = satCols[i];
          if (cs == -1) { cs = x; ce = x; }
          else if (x - ce <= 10) { ce = x; }
          else {
            if (ce - cs >= 6) centers.Add((cs + ce) / 2);
            cs = x; ce = x;
          }
        }
        if (cs != -1 && ce - cs >= 6) centers.Add((cs + ce) / 2);

        List<int> bestRun = new List<int>();
        for (int i = 0; i < centers.Count; i++) {
          List<int> run = new List<int>();
          run.Add(centers[i]);
          for (int j = i + 1; j < centers.Count; j++) {
            int gap = centers[j] - run[run.Count - 1];
            if (gap >= 28 && gap <= 86) {
              run.Add(centers[j]);
            } else if (gap > 86) {
              break;
            }
          }
          if (run.Count > bestRun.Count) bestRun = run;
        }
        if (bestRun.Count < 4) {
          return "{\"ok\":false,\"error\":\"Jumlah ikon reaksi kurang (" + bestRun.Count + ").\"}";
        }

        if (bestRun.Count > 6) {
          int bestStart = 0;
          double bestVar = 1e18;
          for (int s = 0; s <= bestRun.Count - 6; s++) {
            double avg = (bestRun[s + 5] - bestRun[s]) / 5.0;
            double v = 0;
            for (int k = 0; k < 5; k++) {
              double d = (bestRun[s + k + 1] - bestRun[s + k]) - avg;
              v += d * d;
            }
            if (v < bestVar) { bestVar = v; bestStart = s; }
          }
          bestRun = bestRun.GetRange(bestStart, 6);
        }

        List<double> gaps = new List<double>();
        for (int i = 0; i < bestRun.Count - 1; i++) gaps.Add(bestRun[i + 1] - bestRun[i]);
        gaps.Sort();
        double step = gaps.Count > 0 ? gaps[gaps.Count / 2] : 50.0;
        if (step < 28 || step > 85) step = 50.0;
        int firstX = bounds.Left + bestRun[0];
        int centerY = bounds.Top + barCenterRelY;

        List<string> slotJson = new List<string>();
        for (int s = 0; s < 7; s++) {
          int sx = (s < bestRun.Count && bestRun.Count == 6)
            ? bounds.Left + bestRun[s]
            : (int)Math.Round(firstX + s * step);
          slotJson.Add(string.Format("{{\"x\":{0},\"y\":{1}}}", sx, centerY));
        }

        return string.Format(
          System.Globalization.CultureInfo.InvariantCulture,
          "{{\"ok\":true,\"detectedCount\":{0},\"step\":{1:F1},\"centerY\":{2},\"slots\":[{3}]}}",
          bestRun.Count, step, centerY, string.Join(",", slotJson.ToArray())
        );
      }
    });
  }

  private static string CmdMoveMouse(int x, int y) {
    SetProcessDPIAware();
    _agentActing = true;
    try {
      bool ok = DispatchInputs(new INPUT[] { MouseAbsMove(x, y) });
      return string.Format("{{\"ok\":{0},\"x\":{1},\"y\":{2}}}", ok ? "true" : "false", x, y);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdClickAt(int x, int y, string button, int count) {
    SetProcessDPIAware();
    string btn = (button ?? "left").ToLowerInvariant();
    uint down = MOUSEEVENTF_LEFTDOWN, up = MOUSEEVENTF_LEFTUP;
    if (btn == "right") { down = MOUSEEVENTF_RIGHTDOWN; up = MOUSEEVENTF_RIGHTUP; }
    else if (btn == "middle") { down = MOUSEEVENTF_MIDDLEDOWN; up = MOUSEEVENTF_MIDDLEUP; }
    _agentActing = true;
    try {
      bool ok = DispatchInputs(new INPUT[] { MouseAbsMove(x, y) });
      Thread.Sleep(10);
      int clicks = Math.Max(1, Math.Min(3, count));
      for (int i = 0; i < clicks; i++) {
        ok = ok && DispatchInputs(new INPUT[] { MouseFlag(down, 0), MouseFlag(up, 0) });
        if (i + 1 < clicks) Thread.Sleep(35);
      }
      return string.Format("{{\"ok\":{0},\"x\":{1},\"y\":{2},\"button\":\"{3}\",\"clicks\":{4}}}",
        ok ? "true" : "false", x, y, Esc(btn), clicks);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdDrag(int x1, int y1, int x2, int y2, int steps) {
    SetProcessDPIAware();
    int nSteps = Math.Max(4, Math.Min(40, steps));
    _agentActing = true;
    try {
      bool ok = DispatchInputs(new INPUT[] { MouseAbsMove(x1, y1) });
      Thread.Sleep(40);
      ok = ok && DispatchInputs(new INPUT[] { MouseFlag(MOUSEEVENTF_LEFTDOWN, 0) });
      Thread.Sleep(35);
      for (int i = 1; i <= nSteps; i++) {
        int xi = (int)Math.Round(x1 + ((double)(x2 - x1) * i) / nSteps);
        int yi = (int)Math.Round(y1 + ((double)(y2 - y1) * i) / nSteps);
        ok = ok && DispatchInputs(new INPUT[] { MouseAbsMove(xi, yi) });
        Thread.Sleep(10);
      }
      Thread.Sleep(30);
      ok = ok && DispatchInputs(new INPUT[] { MouseFlag(MOUSEEVENTF_LEFTUP, 0) });
      return string.Format("{{\"ok\":{0},\"fromX\":{1},\"fromY\":{2},\"toX\":{3},\"toY\":{4},\"steps\":{5}}}",
        ok ? "true" : "false", x1, y1, x2, y2, nSteps);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdScroll(int deltaY, int x, int y, bool hasPos) {
    SetProcessDPIAware();
    _agentActing = true;
    try {
      bool ok = true;
      if (hasPos) {
        ok = DispatchInputs(new INPUT[] { MouseAbsMove(x, y) });
        Thread.Sleep(12);
      }
      int remaining = deltaY;
      int steps = 0;
      if (remaining == 0) {
        ok = ok && DispatchInputs(new INPUT[] { MouseFlag(MOUSEEVENTF_WHEEL, 0) });
      } else {
        while (remaining != 0 && steps < 8) {
          int chunk = remaining > 0 ? Math.Min(120, remaining) : Math.Max(-120, remaining);
          ok = ok && DispatchInputs(new INPUT[] { MouseFlag(MOUSEEVENTF_WHEEL, unchecked((uint)chunk)) });
          remaining -= chunk;
          steps++;
          if (remaining != 0) Thread.Sleep(6);
        }
      }
      return string.Format("{{\"ok\":{0},\"deltaY\":{1}}}", ok ? "true" : "false", deltaY);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdTypeText(string text, int gapMs, bool shiftEnterNewline) {
    if (text == null) text = "";
    if (text.Length > 1000) {
      return "{\"ok\":false,\"error\":\"Teks melebihi batas aman 1000 karakter.\"}";
    }
    int gap = Math.Max(0, Math.Min(50, gapMs));
    _agentActing = true;
    try {
      for (int i = 0; i < text.Length; i++) {
        char ch = text[i];
        if (ch == '\r') continue;
        if (ch == '\n') {
          if (shiftEnterNewline) {
            DispatchInputs(new INPUT[] {
              KeyInput(0xA0, 0x2A, 0),
              KeyInput(0x0D, 0x1C, 0),
              KeyInput(0x0D, 0x1C, KEYEVENTF_KEYUP),
              KeyInput(0xA0, 0x2A, KEYEVENTF_KEYUP)
            });
          } else {
            DispatchInputs(new INPUT[] {
              KeyInput(0x0D, 0x1C, 0),
              KeyInput(0x0D, 0x1C, KEYEVENTF_KEYUP)
            });
          }
        } else if (char.IsHighSurrogate(ch) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1])) {
          ushort hi = (ushort)ch;
          ushort lo = (ushort)text[i + 1];
          i++;
          DispatchInputs(new INPUT[] {
            KeyInput(0, hi, KEYEVENTF_UNICODE),
            KeyInput(0, lo, KEYEVENTF_UNICODE),
            KeyInput(0, hi, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
            KeyInput(0, lo, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)
          });
        } else {
          DispatchInputs(new INPUT[] {
            KeyInput(0, (ushort)ch, KEYEVENTF_UNICODE),
            KeyInput(0, (ushort)ch, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)
          });
        }
        if (gap > 0) Thread.Sleep(gap);
      }
      return string.Format("{{\"ok\":true,\"chars\":{0}}}", text.Length);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdTapKey(string combo, int count, int gapMs) {
    string[] parts = (combo ?? "").ToLowerInvariant().Split('+');
    List<ushort> vks = new List<ushort>();
    for (int i = 0; i < parts.Length; i++) {
      string p = parts[i].Trim();
      if (p.Length == 0) continue;
      ushort vk;
      if (VkMap.TryGetValue(p, out vk)) vks.Add(vk);
      else return "{\"ok\":false,\"error\":\"Tombol tidak dikenal: " + Esc(p) + "\"}";
    }
    if (vks.Count == 0) return "{\"ok\":false,\"error\":\"Kombinasi tombol kosong.\"}";
    int maxCount = (vks.Count == 1 && (vks[0] == 0x08 || vks[0] == 0x2E || vks[0] == 0x25 || vks[0] == 0x27)) ? 1000 : 50;
    int n = Math.Max(1, Math.Min(maxCount, count));
    int gap = Math.Max(0, Math.Min(50, gapMs));
    _agentActing = true;
    try {
      bool ok = true;
      for (int k = 0; k < n; k++) {
        for (int i = 0; i < vks.Count; i++) {
          ushort vk = vks[i];
          ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
          uint flags = ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u;
          lock (HeldLock) { HeldVks.Add(vk); }
          ok = ok && DispatchInputs(new INPUT[] { KeyInput(vk, scan, flags) });
          if (vks.Count > 1) Thread.Sleep(8);
        }
        Thread.Sleep(1);
        for (int i = vks.Count - 1; i >= 0; i--) {
          ushort vk = vks[i];
          ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
          uint flags = KEYEVENTF_KEYUP | (ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
          ok = ok && DispatchInputs(new INPUT[] { KeyInput(vk, scan, flags) });
          lock (HeldLock) { HeldVks.Remove(vk); }
          if (vks.Count > 1) Thread.Sleep(5);
        }
        if (gap > 0 && k + 1 < n) Thread.Sleep(gap);
      }
      return string.Format("{{\"ok\":{0},\"combo\":\"{1}\",\"count\":{2}}}", ok ? "true" : "false", Esc(combo), n);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdPressCombo(string combo) {
    string[] parts = (combo ?? "").ToLowerInvariant().Split('+');
    List<ushort> vks = new List<ushort>();
    for (int i = 0; i < parts.Length; i++) {
      string p = parts[i].Trim();
      if (p.Length == 0) continue;
      ushort vk;
      if (VkMap.TryGetValue(p, out vk)) vks.Add(vk);
      else return "{\"ok\":false,\"error\":\"Tombol tidak dikenal: " + Esc(p) + "\"}";
    }
    if (vks.Count == 0) return "{\"ok\":false,\"error\":\"Kombinasi tombol kosong.\"}";

    _agentActing = true;
    try {
      bool ok = true;
      for (int i = 0; i < vks.Count; i++) {
        ushort vk = vks[i];
        ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
        uint flags = ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u;
        lock (HeldLock) { HeldVks.Add(vk); }
        ok = ok && DispatchInputs(new INPUT[] { KeyInput(vk, scan, flags) });
        if (vks.Count > 1) Thread.Sleep(12);
      }
      Thread.Sleep(vks.Count > 1 ? 18 : 10);
      for (int i = vks.Count - 1; i >= 0; i--) {
        ushort vk = vks[i];
        ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
        uint flags = KEYEVENTF_KEYUP | (ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
        ok = ok && DispatchInputs(new INPUT[] { KeyInput(vk, scan, flags) });
        lock (HeldLock) { HeldVks.Remove(vk); }
        if (vks.Count > 1) Thread.Sleep(8);
      }
      return string.Format("{{\"ok\":{0},\"combo\":\"{1}\"}}", ok ? "true" : "false", Esc(combo));
    } finally {
      _agentActing = false;
    }
  }

  private static string RoleOf(AutomationElement el) {
    try {
      ControlType ct = el.Current.ControlType;
      if (ct == null) return "unknown";
      string n = ct.ProgrammaticName ?? "";
      return n.Replace("ControlType.", "").ToLowerInvariant();
    } catch { return "unknown"; }
  }

  private static bool IsInteractiveRole(string role) {
    return role == "button" || role == "edit" || role == "menuitem" || role == "tabitem" ||
           role == "tab" || role == "hyperlink" || role == "checkbox" || role == "radiobutton" ||
           role == "combobox" || role == "listitem" || role == "document" || role == "splitbutton" ||
           role == "slider" || role == "spinner" || role == "thumb";
  }

  private static string FormatRuntimeId(int[] rid) {
    if (rid == null || rid.Length == 0) return "";
    StringBuilder sb = new StringBuilder(rid.Length * 4);
    for (int i = 0; i < rid.Length; i++) {
      if (i > 0) sb.Append('.');
      sb.Append(rid[i]);
    }
    return sb.ToString();
  }

  private static string RuntimeIdStrCached(AutomationElement cachedEl, AutomationElement fallbackEl) {
    try {
      object v = cachedEl.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty, true);
      int[] rid = v as int[];
      if (rid != null && rid.Length > 0) return FormatRuntimeId(rid);
    } catch {}
    try {
      return FormatRuntimeId(fallbackEl.GetRuntimeId());
    } catch { return ""; }
  }

  private static string CmdSnapshotUia(string appFilter, long explicitHwnd, bool interactiveOnly, int maxElements) {
    return RunOnInputDesktop(() => {
      IntPtr h = explicitHwnd > 0 ? new IntPtr(explicitHwnd) : IntPtr.Zero;
      if (h == IntPtr.Zero || !IsWindow(h)) {
        if (!string.IsNullOrEmpty(appFilter)) {
          h = FindWindowHandle(appFilter, appFilter);
        } else {
          h = GetForegroundWindow();
        }
      }
      if (h == IntPtr.Zero || !IsWindow(h)) {
        return "{\"ok\":false,\"error\":\"Jendela target tidak ditemukan untuk snapshot UIA.\"}";
      }
      string pn, wt; RECT wr;
      GetWinMeta(h, out pn, out wt, out wr);
      AutomationElement root = AutomationElement.FromHandle(h);
      if (root == null) return "{\"ok\":false,\"error\":\"Tidak bisa membaca root UIAutomation.\"}";
      if (string.Equals(pn, "explorer", StringComparison.OrdinalIgnoreCase) &&
          (string.IsNullOrEmpty(wt) || string.Equals(wt, "Program Manager", StringComparison.OrdinalIgnoreCase))) {
        try {
          AutomationElement defView = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ClassNameProperty, "SysListView32"));
          if (defView == null) {
            IntPtr desktopLv = FindWindowHandle("", "FolderView");
            if (desktopLv != IntPtr.Zero) defView = AutomationElement.FromHandle(desktopLv);
          }
          if (defView != null) root = defView;
        } catch {}
      }

      CacheRequest cache = new CacheRequest();
      cache.TreeScope = TreeScope.Element;
      cache.Add(AutomationElement.ControlTypeProperty);
      cache.Add(AutomationElement.NameProperty);
      cache.Add(AutomationElement.AutomationIdProperty);
      cache.Add(AutomationElement.ClassNameProperty);
      cache.Add(AutomationElement.HelpTextProperty);
      cache.Add(AutomationElement.IsEnabledProperty);
      cache.Add(AutomationElement.IsOffscreenProperty);
      cache.Add(AutomationElement.IsPasswordProperty);
      cache.Add(AutomationElement.BoundingRectangleProperty);
      cache.Add(AutomationElement.RuntimeIdProperty);

      List<string> results = new List<string>(maxElements);
      Queue<KeyValuePair<AutomationElement, string>> q = new Queue<KeyValuePair<AutomationElement, string>>();
      q.Enqueue(new KeyValuePair<AutomationElement, string>(root, "content"));
      int scanned = 0;
      int maxNodes = Math.Max(160, maxElements * 10);
      Stopwatch sw = Stopwatch.StartNew();
      long budgetMs = 2600;
      bool truncated = false;
      TreeWalker walker = TreeWalker.ControlViewWalker;

      using (cache.Activate()) {
        while (q.Count > 0 && results.Count < maxElements && scanned < maxNodes) {
          if (sw.ElapsedMilliseconds >= budgetMs) {
            truncated = true;
            break;
          }
          KeyValuePair<AutomationElement, string> cur = q.Dequeue();
          AutomationElement el = cur.Key;
          string layer = cur.Value;
          scanned++;

          try {
            if (el != root) {
              AutomationElement cachedEl = el.GetUpdatedCache(cache);
              ControlType ct = cachedEl.Cached.ControlType;
              string role = ct != null ? (ct.ProgrammaticName ?? "").Replace("ControlType.", "").ToLowerInvariant() : "unknown";
              string cn = cachedEl.Cached.ClassName ?? "";
              if (role == "menu") layer = "menu";
              else if (role == "toolbar") layer = "toolbar";
              else if (role == "pane") {
                string cnLow = cn.ToLowerInvariant();
                if (cnLow.Contains("dialog") || cnLow.Contains("modal")) layer = "dialog";
                else if (cnLow.Contains("popup") || cnLow.Contains("popover")) layer = "popover";
              }

              bool offscreen = cachedEl.Cached.IsOffscreen;
              bool isPwd = cachedEl.Cached.IsPassword;
              string name = cachedEl.Cached.Name ?? "";
              string aid = cachedEl.Cached.AutomationId ?? "";
              string help = cachedEl.Cached.HelpText ?? "";
              bool enabled = cachedEl.Cached.IsEnabled;
              Rect b = cachedEl.Cached.BoundingRectangle;

              bool keep = !interactiveOnly || IsInteractiveRole(role) || isPwd;
              if (keep && !offscreen && !double.IsInfinity(b.Width) && b.Width > 2 && b.Height > 2 && (name.Length > 0 || aid.Length > 0 || isPwd || role == "edit" || role == "slider" || role == "spinner")) {
                string val = "";
                string extraRange = "";
                if (!isPwd && (role == "edit" || role == "combobox" || role == "spinner" || role == "slider")) {
                  try {
                    object vp;
                    if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) {
                      val = ((ValuePattern)vp).Current.Value ?? "";
                    }
                  } catch {}
                  if (role == "slider" || role == "spinner") {
                    try {
                      object rp;
                      if (el.TryGetCurrentPattern(RangeValuePattern.Pattern, out rp)) {
                        var rv = (RangeValuePattern)rp;
                        double rVal = rv.Current.Value;
                        double rMin = rv.Current.Minimum;
                        double rMax = rv.Current.Maximum;
                        if (string.IsNullOrEmpty(val)) val = rVal.ToString(System.Globalization.CultureInfo.InvariantCulture);
                        extraRange = string.Format(System.Globalization.CultureInfo.InvariantCulture, ",\"rangeMin\":{0},\"rangeMax\":{1},\"rangeVal\":{2}", rMin, rMax, rVal);
                      }
                    } catch {}
                  }
                }
                results.Add(string.Format(
                  "{{\"role\":\"{0}\",\"name\":\"{1}\",\"value\":\"{2}\",\"help\":\"{3}\",\"automationId\":\"{4}\",\"className\":\"{5}\",\"layer\":\"{6}\",\"isPassword\":{7},\"enabled\":{8},\"offscreen\":false,\"patterns\":{9},\"runtimeId\":\"{10}\"{11},\"rect\":{12}}}",
                  Esc(role), Esc(name), Esc(val), Esc(help), Esc(aid), Esc(cn), Esc(layer),
                  isPwd ? "true" : "false", enabled ? "true" : "false",
                  "[]", Esc(RuntimeIdStrCached(cachedEl, el)), extraRange,
                  RectJson((int)Math.Round(b.Left), (int)Math.Round(b.Top), (int)Math.Round(b.Width), (int)Math.Round(b.Height))
                ));
              }
            }

            if (sw.ElapsedMilliseconds >= budgetMs) {
              truncated = true;
              break;
            }
            AutomationElement child = walker.GetFirstChild(el);
            int kids = 0;
            while (child != null && kids < 40 && q.Count < maxNodes && sw.ElapsedMilliseconds < budgetMs) {
              q.Enqueue(new KeyValuePair<AutomationElement, string>(child, layer));
              child = walker.GetNextSibling(child);
              kids++;
            }
          } catch {}
        }
      }

      return string.Format(
        "{{\"ok\":true,\"hwnd\":{0},\"processName\":\"{1}\",\"windowTitle\":\"{2}\",\"scannedNodes\":{3},\"truncated\":{4},\"windowRect\":{5},\"elements\":[{6}]}}",
        h.ToInt64(), Esc(pn), Esc(wt), scanned, truncated ? "true" : "false",
        RectJson(wr.Left, wr.Top, wr.Right - wr.Left, wr.Bottom - wr.Top),
        string.Join(",", results.ToArray())
      );
    });
  }

  private static AutomationElement FindByRuntimeId(AutomationElement root, string ridStr) {
    if (string.IsNullOrEmpty(ridStr)) return null;
    string[] parts = ridStr.Split('.');
    int[] target = new int[parts.Length];
    for (int i = 0; i < parts.Length; i++) {
      if (!int.TryParse(parts[i], out target[i])) return null;
    }
    try {
      return root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.RuntimeIdProperty, target));
    } catch { return null; }
  }

  private static string CmdActUia(long hwndVal, string runtimeId, string op, string value, string mode) {
    return RunOnInputDesktop(() => {
      IntPtr h = new IntPtr(hwndVal);
      if (h == IntPtr.Zero || !IsWindow(h)) return "{\"ok\":false,\"code\":\"STALE_REF\",\"error\":\"Jendela target sudah ditutup.\"}";
      AutomationElement root = AutomationElement.FromHandle(h);
      if (root == null) return "{\"ok\":false,\"code\":\"STALE_REF\",\"error\":\"Root UIA tidak tersedia.\"}";
      AutomationElement el = FindByRuntimeId(root, runtimeId);
      if (el == null) return "{\"ok\":false,\"code\":\"STALE_REF\",\"error\":\"Elemen sudah berubah atau tidak ditemukan lagi.\"}";

      string role = RoleOf(el);
      string name = "";
      Rect b = Rect.Empty;
      try { name = el.Current.Name ?? ""; b = el.Current.BoundingRectangle; } catch {}
      int cx = double.IsInfinity(b.Width) ? 0 : (int)Math.Round(b.Left + b.Width / 2.0);
      int cy = double.IsInfinity(b.Height) ? 0 : (int)Math.Round(b.Top + b.Height / 2.0);
      string act = (op ?? "invoke").ToLowerInvariant();
      string execMode = (mode ?? "headless").ToLowerInvariant();

      object pat;
      if (act == "double_click" || act == "open") {
        if (b.Width > 0 && b.Height > 0 && !double.IsInfinity(b.Width)) {
          SetForegroundWindow(h);
          Thread.Sleep(50);
          CmdClickAt(cx, cy, "left", 2);
          return string.Format("{{\"ok\":true,\"mode\":\"headed\",\"pattern\":\"DoubleClick\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
            Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
        }
      }

      if (execMode == "headless") {
        if (act == "set_value" || act == "type") {
          if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat)) {
            ((ValuePattern)pat).SetValue(value ?? "");
            return string.Format("{{\"ok\":true,\"mode\":\"headless\",\"pattern\":\"ValuePattern\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        } else if (act == "toggle") {
          if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) {
            ((TogglePattern)pat).Toggle();
            return string.Format("{{\"ok\":true,\"mode\":\"headless\",\"pattern\":\"TogglePattern\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        } else if (act == "select") {
          if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) {
            ((SelectionItemPattern)pat).Select();
            return string.Format("{{\"ok\":true,\"mode\":\"headless\",\"pattern\":\"SelectionItemPattern\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        } else if (act == "focus") {
          el.SetFocus();
          return string.Format("{{\"ok\":true,\"mode\":\"headless\",\"pattern\":\"SetFocus\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
            Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
        } else {
          if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) {
            ((InvokePattern)pat).Invoke();
            return string.Format("{{\"ok\":true,\"mode\":\"headless\",\"pattern\":\"InvokePattern\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
          if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) {
            ((SelectionItemPattern)pat).Select();
            return string.Format("{{\"ok\":true,\"mode\":\"headless\",\"pattern\":\"SelectionItemPattern\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
          if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) {
            ((TogglePattern)pat).Toggle();
            return string.Format("{{\"ok\":true,\"mode\":\"headless\",\"pattern\":\"TogglePattern\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        }
      }

      if (b.Width > 0 && b.Height > 0 && !double.IsInfinity(b.Width)) {
        SetForegroundWindow(h);
        Thread.Sleep(60);
        int clickCount = (role == "listitem" && (act == "open" || act == "double_click")) ? 2 : 1;
        CmdClickAt(cx, cy, "left", clickCount);
        if ((act == "type" || act == "set_value") && !string.IsNullOrEmpty(value)) {
          Thread.Sleep(40);
          CmdTypeText(value, 15, false);
        }
        return string.Format("{{\"ok\":true,\"mode\":\"headed\",\"pattern\":\"BoundingRectClick\",\"role\":\"{0}\",\"name\":\"{1}\",\"rect\":{2}}}",
          Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
      }

      return "{\"ok\":false,\"error\":\"Elemen tidak mendukung pola UIA maupun koordinat klik.\"}";
    });
  }

  private static ImageCodecInfo _jpegEncoderCache = null;
  private static ImageCodecInfo GetJpegEncoder() {
    if (_jpegEncoderCache != null) return _jpegEncoderCache;
    ImageCodecInfo[] codecs = ImageCodecInfo.GetImageEncoders();
    for (int i = 0; i < codecs.Length; i++) {
      if (codecs[i].FormatID == ImageFormat.Jpeg.Guid) {
        _jpegEncoderCache = codecs[i];
        return _jpegEncoderCache;
      }
    }
    return null;
  }

  private static byte[] ExtractGrayThumb96x60(Bitmap src) {
    byte[] thumb = new byte[96 * 60];
    using (Bitmap th = new Bitmap(96, 60, PixelFormat.Format24bppRgb)) {
      using (Graphics tg = Graphics.FromImage(th)) {
        tg.InterpolationMode = InterpolationMode.Bilinear;
        tg.DrawImage(src, 0, 0, 96, 60);
      }
      BitmapData bd = th.LockBits(new Rectangle(0, 0, 96, 60), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
      int stride = bd.Stride;
      byte[] raw = new byte[Math.Abs(stride) * 60];
      Marshal.Copy(bd.Scan0, raw, 0, raw.Length);
      th.UnlockBits(bd);
      for (int y = 0; y < 60; y++) {
        int row = y * stride;
        for (int x = 0; x < 96; x++) {
          int b = raw[row + x * 3];
          int gr = raw[row + x * 3 + 1];
          int r = raw[row + x * 3 + 2];
          thumb[y * 96 + x] = (byte)((r * 299 + gr * 587 + b * 114) / 1000);
        }
      }
    }
    return thumb;
  }

  private static byte[] EncodeJpeg(Bitmap bmp, int quality) {
    using (MemoryStream ms = new MemoryStream()) {
      ImageCodecInfo enc = GetJpegEncoder();
      if (enc != null) {
        using (EncoderParameters ep = new EncoderParameters(1))
        using (EncoderParameter qParam = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(30, Math.Min(95, quality)))) {
          ep.Param[0] = qParam;
          bmp.Save(ms, enc, ep);
        }
      } else {
        bmp.Save(ms, ImageFormat.Jpeg);
      }
      return ms.ToArray();
    }
  }

  // Super-ringan: hanya thumbnail grayscale 96x60 untuk ChangeGate diff lokal (tanpa JPEG encode & tanpa UIA password walk!)
  private static string CmdCaptureThumb() {
    return RunOnInputDesktop(() => {
      SetProcessDPIAware();
      Rectangle bounds = Screen.PrimaryScreen.Bounds;
      using (Bitmap full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) {
          g.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
        }
        byte[] thumb = ExtractGrayThumb96x60(full);
        return string.Format(
          "{{\"ok\":true,\"screenWidth\":{0},\"screenHeight\":{1},\"thumbB64\":\"{2}\"}}",
          bounds.Width, bounds.Height, Convert.ToBase64String(thumb)
        );
      }
    });
  }

  private static void MaskPasswordFields(Graphics g, IntPtr fg, Rectangle bounds, int maxNodes, long budgetMs) {
    try {
      Stopwatch psw = Stopwatch.StartNew();
      AutomationElement focused = AutomationElement.FocusedElement;
      if (focused != null && focused.Current.IsPassword) {
        Rect pr = focused.Current.BoundingRectangle;
        if (!double.IsInfinity(pr.Width) && pr.Width > 0 && pr.Height > 0) {
          g.FillRectangle(Brushes.Black, (int)pr.Left - bounds.Left - 2, (int)pr.Top - bounds.Top - 2, (int)pr.Width + 4, (int)pr.Height + 4);
        }
      }
      if (fg != IntPtr.Zero && psw.ElapsedMilliseconds < (budgetMs - 40)) {
        AutomationElement root = AutomationElement.FromHandle(fg);
        if (root != null) {
          Queue<AutomationElement> pq = new Queue<AutomationElement>();
          pq.Enqueue(root);
          TreeWalker tw = TreeWalker.ControlViewWalker;
          int pscan = 0;
          while (pq.Count > 0 && pscan < maxNodes && psw.ElapsedMilliseconds < budgetMs) {
            AutomationElement cur = pq.Dequeue();
            pscan++;
            try {
              if (cur != root && cur.Current.IsPassword) {
                Rect pr = cur.Current.BoundingRectangle;
                if (!double.IsInfinity(pr.Width) && pr.Width > 0 && pr.Height > 0) {
                  g.FillRectangle(Brushes.Black, (int)pr.Left - bounds.Left - 2, (int)pr.Top - bounds.Top - 2, (int)pr.Width + 4, (int)pr.Height + 4);
                }
              }
              AutomationElement c = tw.GetFirstChild(cur);
              int kc = 0;
              while (c != null && kc < 12 && psw.ElapsedMilliseconds < budgetMs) {
                pq.Enqueue(c);
                c = tw.GetNextSibling(c);
                kc++;
              }
            } catch {}
          }
        }
      }
    } catch {}
  }

  private static string CmdCaptureScreen(bool maskPasswords, int maxEdge, int quality) {
    return RunOnInputDesktop(() => {
      SetProcessDPIAware();
      Rectangle bounds = Screen.PrimaryScreen.Bounds;
      IntPtr fg = GetForegroundWindow();
      string pn, wt; RECT wr;
      GetWinMeta(fg, out pn, out wt, out wr);

      using (Bitmap full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) {
          g.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
          if (maskPasswords) MaskPasswordFields(g, fg, bounds, 60, 180);
        }

        byte[] thumb = ExtractGrayThumb96x60(full);

        int outW = full.Width;
        int outH = full.Height;
        int edge = Math.Max(outW, outH);
        Bitmap toEncode = full;
        Bitmap scaled = null;
        if (maxEdge > 0 && edge > maxEdge) {
          double ratio = (double)maxEdge / edge;
          outW = Math.Max(1, (int)Math.Round(full.Width * ratio));
          outH = Math.Max(1, (int)Math.Round(full.Height * ratio));
          scaled = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
          using (Graphics sg = Graphics.FromImage(scaled)) {
            sg.InterpolationMode = InterpolationMode.Bilinear;
            sg.DrawImage(full, 0, 0, outW, outH);
          }
          toEncode = scaled;
        }

        byte[] jpgBytes = EncodeJpeg(toEncode, quality);
        if (scaled != null) scaled.Dispose();

        return string.Format(
          "{{\"ok\":true,\"width\":{0},\"height\":{1},\"screenWidth\":{2},\"screenHeight\":{3},\"processName\":\"{4}\",\"windowTitle\":\"{5}\",\"thumbB64\":\"{6}\",\"imageB64\":\"{7}\"}}",
          outW, outH, bounds.Width, bounds.Height, Esc(pn), Esc(wt),
          Convert.ToBase64String(thumb),
          Convert.ToBase64String(jpgBytes)
        );
      }
    });
  }

  private static string CmdCaptureGrid(bool maskPasswords, int rx, int ry, int rw, int rh, int cols, int rows, int maxEdge, int quality, bool includeThumb) {
    return RunOnInputDesktop(() => {
      SetProcessDPIAware();
      Rectangle bounds = Screen.PrimaryScreen.Bounds;
      IntPtr fg = GetForegroundWindow();
      string pn, wt; RECT wr;
      GetWinMeta(fg, out pn, out wt, out wr);

      int cCols = Math.Max(2, Math.Min(12, cols));
      int cRows = Math.Max(2, Math.Min(10, rows));

      Rectangle crop = bounds;
      if (rw > 20 && rh > 20) {
        int cx1 = Math.Max(bounds.Left, rx);
        int cy1 = Math.Max(bounds.Top, ry);
        int cx2 = Math.Min(bounds.Right, rx + rw);
        int cy2 = Math.Min(bounds.Bottom, ry + rh);
        if (cx2 - cx1 > 20 && cy2 - cy1 > 20) {
          crop = new Rectangle(cx1, cy1, cx2 - cx1, cy2 - cy1);
        }
      }

      // Hanya capture area crop bila tidak butuh thumbnail full-screen (hemat GDI copy untuk Stage 2 zoom!)
      Rectangle capBounds = includeThumb ? bounds : crop;
      string thumbB64 = "";
      using (Bitmap full = new Bitmap(capBounds.Width, capBounds.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) {
          g.CopyFromScreen(capBounds.Location, System.Drawing.Point.Empty, capBounds.Size);
          if (maskPasswords) MaskPasswordFields(g, fg, capBounds, 50, 160);
        }

        if (includeThumb) {
          thumbB64 = Convert.ToBase64String(ExtractGrayThumb96x60(full));
        }

        int outW = crop.Width;
        int outH = crop.Height;
        int edge = Math.Max(outW, outH);
        int targetMax = maxEdge > 100 ? maxEdge : 1024;
        if (edge > targetMax) {
          double ratio = (double)targetMax / edge;
          outW = Math.Max(64, (int)Math.Round(outW * ratio));
          outH = Math.Max(64, (int)Math.Round(outH * ratio));
        } else if (edge < 560) {
          double ratio = Math.Min(3.0, 640.0 / Math.Max(1, edge));
          outW = Math.Max(64, (int)Math.Round(outW * ratio));
          outH = Math.Max(64, (int)Math.Round(outH * ratio));
        }

        Rectangle srcRel = new Rectangle(crop.X - capBounds.Left, crop.Y - capBounds.Top, crop.Width, crop.Height);
        using (Bitmap canvas = new Bitmap(outW, outH, PixelFormat.Format24bppRgb)) {
          using (Graphics cg = Graphics.FromImage(canvas)) {
            cg.InterpolationMode = InterpolationMode.HighQualityBicubic;
            cg.DrawImage(full, new Rectangle(0, 0, outW, outH), srcRel, GraphicsUnit.Pixel);

            double cellW = (double)outW / cCols;
            double cellH = (double)outH / cRows;
            using (Pen gridPen = new Pen(Color.FromArgb(145, 255, 214, 0), 1f))
            using (SolidBrush pillBrush = new SolidBrush(Color.FromArgb(180, 0, 0, 0)))
            using (Font lblFont = new Font("Arial", Math.Max(7.5f, Math.Min(10.5f, (float)(Math.Min(cellW, cellH) * 0.22))), FontStyle.Bold)) {
              for (int i = 1; i < cCols; i++) {
                int lx = (int)Math.Round(i * cellW);
                cg.DrawLine(gridPen, lx, 0, lx, outH);
              }
              for (int j = 1; j < cRows; j++) {
                int ly = (int)Math.Round(j * cellH);
                cg.DrawLine(gridPen, 0, ly, outW, ly);
              }
              const string letters = "ABCDEFGHIJKL";
              for (int r = 0; r < cRows; r++) {
                for (int c = 0; c < cCols; c++) {
                  string lbl = letters[c].ToString() + r.ToString();
                  SizeF sz = cg.MeasureString(lbl, lblFont);
                  int px = (int)Math.Round(c * cellW) + 2;
                  int py = (int)Math.Round(r * cellH) + 2;
                  cg.FillRectangle(pillBrush, px, py, (int)Math.Ceiling(sz.Width) + 1, (int)Math.Ceiling(sz.Height));
                  cg.DrawString(lbl, lblFont, Brushes.Yellow, px, py);
                }
              }
            }
          }

          byte[] jpgBytes = EncodeJpeg(canvas, Math.Max(35, Math.Min(92, quality)));

          return string.Format(
            "{{\"ok\":true,\"width\":{0},\"height\":{1},\"screenWidth\":{2},\"screenHeight\":{3},\"regionX\":{4},\"regionY\":{5},\"regionW\":{6},\"regionH\":{7},\"cols\":{8},\"rows\":{9},\"processName\":\"{10}\",\"windowTitle\":\"{11}\",\"thumbB64\":\"{12}\",\"imageB64\":\"{13}\"}}",
            outW, outH, bounds.Width, bounds.Height,
            crop.X, crop.Y, crop.Width, crop.Height,
            cCols, cRows,
            Esc(pn), Esc(wt),
            thumbB64,
            Convert.ToBase64String(jpgBytes)
          );
        }
      }
    });
  }

  private static string CmdSetClipboardFiles(string pathsJoined) {
    try {
      if (string.IsNullOrWhiteSpace(pathsJoined)) {
        return "{\"ok\":false,\"error\":\"Daftar file kosong.\"}";
      }
      string[] rawParts = pathsJoined.Split(new char[] { '\n', '\r' }, StringSplitOptions.RemoveEmptyEntries);
      StringCollection sc = new StringCollection();
      List<string> savedJson = new List<string>();
      for (int i = 0; i < rawParts.Length; i++) {
        string p = rawParts[i].Trim();
        if (p.Length == 0) continue;
        if (File.Exists(p) || Directory.Exists(p)) {
          sc.Add(p);
          savedJson.Add("\"" + Esc(p) + "\"");
        }
      }
      if (sc.Count == 0) {
        return "{\"ok\":false,\"error\":\"File atau folder tidak ditemukan di disk.\"}";
      }
      System.Windows.Forms.Clipboard.SetFileDropList(sc);
      return string.Format("{{\"ok\":true,\"count\":{0},\"paths\":[{1}]}}", sc.Count, string.Join(",", savedJson.ToArray()));
    } catch (Exception ex) {
      return "{\"ok\":false,\"error\":\"" + Esc(ex.Message) + "\"}";
    }
  }

  private static string CmdGetClipboardFiles() {
    try {
      if (!System.Windows.Forms.Clipboard.ContainsFileDropList()) {
        return "{\"ok\":true,\"count\":0,\"items\":[]}";
      }
      StringCollection sc = System.Windows.Forms.Clipboard.GetFileDropList();
      List<string> jsonItems = new List<string>();
      for (int i = 0; i < sc.Count; i++) {
        string p = sc[i];
        if (string.IsNullOrEmpty(p)) continue;
        bool isDir = Directory.Exists(p);
        string name = Path.GetFileName(p.TrimEnd('\\', '/'));
        if (string.IsNullOrEmpty(name)) name = p;
        jsonItems.Add(string.Format("{{\"path\":\"{0}\",\"name\":\"{1}\",\"isDir\":{2}}}", Esc(p), Esc(name), isDir ? "true" : "false"));
      }
      return string.Format("{{\"ok\":true,\"count\":{0},\"items\":[{1}]}}", jsonItems.Count, string.Join(",", jsonItems.ToArray()));
    } catch (Exception ex) {
      return "{\"ok\":false,\"error\":\"" + Esc(ex.Message) + "\"}";
    }
  }

  private static string CmdFocusedElement() {
    return RunOnInputDesktop(() => {
      try {
        AutomationElement el = AutomationElement.FocusedElement;
        if (el == null) return "{\"ok\":false,\"error\":\"Tidak ada elemen fokus.\"}";
        string role = RoleOf(el);
        string name = "";
        string aid = "";
        bool isPwd = false;
        try { name = el.Current.Name ?? ""; } catch {}
        try { aid = el.Current.AutomationId ?? ""; } catch {}
        try { isPwd = el.Current.IsPassword; } catch {}
        Rect b = Rect.Empty;
        try { b = el.Current.BoundingRectangle; } catch {}
        int rx = 0, ry = 0, rw = 0, rh = 0;
        if (!b.IsEmpty && !double.IsInfinity(b.Width) && !double.IsInfinity(b.Height)) {
          rx = (int)Math.Round(b.Left);
          ry = (int)Math.Round(b.Top);
          rw = (int)Math.Round(b.Width);
          rh = (int)Math.Round(b.Height);
        }
        return string.Format(
          "{{\"ok\":true,\"role\":\"{0}\",\"name\":\"{1}\",\"automationId\":\"{2}\",\"isPassword\":{3},\"rect\":{4}}}",
          Esc(role), Esc(name), Esc(aid), isPwd ? "true" : "false", RectJson(rx, ry, rw, rh)
        );
      } catch (Exception ex) {
        return "{\"ok\":false,\"error\":\"" + Esc(ex.Message) + "\"}";
      }
    });
  }

  public static string SaveScreenPng(string outPath) {
    return SaveRegionPng(outPath, 0, 0, 0, 0);
  }

  public static string SaveRegionPng(string outPath, int rx, int ry, int rw, int rh) {
    return RunOnInputDesktop(() => {
      SetProcessDPIAware();
      Rectangle screen = Screen.PrimaryScreen.Bounds;
      Rectangle bounds = screen;
      if (rw > 20 && rh > 20) {
        Rectangle req = new Rectangle(rx, ry, rw, rh);
        Rectangle clipped = Rectangle.Intersect(screen, req);
        if (clipped.Width > 20 && clipped.Height > 20) bounds = clipped;
      }
      using (Bitmap full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) {
          g.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
        }
        full.Save(outPath, ImageFormat.Png);
      }
      return string.Format("{{\"ok\":true,\"left\":{0},\"top\":{1},\"width\":{2},\"height\":{3}}}",
        bounds.Left, bounds.Top, bounds.Width, bounds.Height);
    });
  }

  // Capture BGRA32 mentah langsung untuk Windows.Graphics.Imaging.SoftwareBitmap.CreateCopyFromBuffer (tanpa encode/decode BMP!)
  public static object[] CaptureRegionBgraInMemory(int rx, int ry, int rw, int rh) {
    try {
      SetProcessDPIAware();
      Rectangle screen = Screen.PrimaryScreen.Bounds;
      Rectangle bounds = screen;
      if (rw > 20 && rh > 20) {
        Rectangle req = new Rectangle(rx, ry, rw, rh);
        Rectangle clipped = Rectangle.Intersect(screen, req);
        if (clipped.Width > 20 && clipped.Height > 20) bounds = clipped;
      }
      using (Bitmap full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb)) {
        using (Graphics g = Graphics.FromImage(full)) {
          g.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
        }
        BitmapData bd = full.LockBits(new Rectangle(0, 0, full.Width, full.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        int byteLen = Math.Abs(bd.Stride) * full.Height;
        byte[] raw = new byte[byteLen];
        Marshal.Copy(bd.Scan0, raw, 0, byteLen);
        full.UnlockBits(bd);
        return new object[] { true, bounds.Left, bounds.Top, bounds.Width, bounds.Height, raw };
      }
    } catch {
      return new object[] { false, 0, 0, 0, 0, new byte[0] };
    }
  }

  private static PropertyInfo _ocrLinesProp, _ocrLineTextProp, _ocrLineWordsProp, _ocrWordTextProp, _ocrWordRectProp;
  private static PropertyInfo _rectXProp, _rectYProp, _rectWProp, _rectHProp;

  private static void AppendEsc(StringBuilder sb, string s) {
    if (string.IsNullOrEmpty(s)) return;
    for (int i = 0; i < s.Length; i++) {
      char c = s[i];
      if (c == '\\') sb.Append("\\\\");
      else if (c == '"') sb.Append("\\\"");
      else if (c == '\n') sb.Append("\\n");
      else if (c == '\r') sb.Append("\\r");
      else if (c == '\t') sb.Append("\\t");
      else if (c < 32) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
  }

  // Serialisasi Windows.Media.Ocr.OcrResult langsung di C# (tanpa ribuan iterasi interpreter PowerShell!)
  public static string FormatOcrResultJson(object ocrRes, int ox, int oy, int mw, int mh) {
    if (ocrRes == null) return "{\"ok\":false,\"error\":\"OcrResult null.\"}";
    if (_ocrLinesProp == null) {
      _ocrLinesProp = ocrRes.GetType().GetProperty("Lines");
    }
    IEnumerable lines = _ocrLinesProp != null ? (_ocrLinesProp.GetValue(ocrRes, null) as IEnumerable) : null;
    StringBuilder sb = new StringBuilder(16384);
    sb.Append("{\"ok\":true,\"width\":").Append(mw).Append(",\"height\":").Append(mh).Append(",\"lines\":[");
    int li = 0;
    if (lines != null) {
      StringBuilder wsb = new StringBuilder(512);
      foreach (object line in lines) {
        if (line == null) continue;
        if (_ocrLineTextProp == null) {
          Type lt = line.GetType();
          _ocrLineTextProp = lt.GetProperty("Text");
          _ocrLineWordsProp = lt.GetProperty("Words");
        }
        IEnumerable words = _ocrLineWordsProp != null ? (_ocrLineWordsProp.GetValue(line, null) as IEnumerable) : null;
        if (words == null) continue;
        int minX = 999999, minY = 999999, maxX = -999999, maxY = -999999;
        wsb.Length = 0;
        int wi = 0;
        foreach (object w in words) {
          if (w == null) continue;
          if (_ocrWordTextProp == null) {
            Type wt = w.GetType();
            _ocrWordTextProp = wt.GetProperty("Text");
            _ocrWordRectProp = wt.GetProperty("BoundingRect");
          }
          object rectObj = _ocrWordRectProp != null ? _ocrWordRectProp.GetValue(w, null) : null;
          if (rectObj == null) continue;
          if (_rectXProp == null) {
            Type rt = rectObj.GetType();
            _rectXProp = rt.GetProperty("X");
            _rectYProp = rt.GetProperty("Y");
            _rectWProp = rt.GetProperty("Width");
            _rectHProp = rt.GetProperty("Height");
          }
          int wx = (int)Math.Round(Convert.ToDouble(_rectXProp.GetValue(rectObj, null))) + ox;
          int wy = (int)Math.Round(Convert.ToDouble(_rectYProp.GetValue(rectObj, null))) + oy;
          int ww = (int)Math.Round(Convert.ToDouble(_rectWProp.GetValue(rectObj, null)));
          int wh = (int)Math.Round(Convert.ToDouble(_rectHProp.GetValue(rectObj, null)));
          if (wx < minX) minX = wx;
          if (wy < minY) minY = wy;
          if (wx + ww > maxX) maxX = wx + ww;
          if (wy + wh > maxY) maxY = wy + wh;
          if (wi > 0) wsb.Append(',');
          string wText = _ocrWordTextProp != null ? (_ocrWordTextProp.GetValue(w, null) as string) : "";
          wsb.Append("{\"text\":\"");
          AppendEsc(wsb, wText);
          wsb.Append("\",\"rect\":{\"x\":").Append(wx)
             .Append(",\"y\":").Append(wy)
             .Append(",\"w\":").Append(ww)
             .Append(",\"h\":").Append(wh)
             .Append(",\"centerX\":").Append(wx + (ww / 2))
             .Append(",\"centerY\":").Append(wy + (wh / 2))
             .Append("}}");
          wi++;
        }
        if (wi > 0) {
          int lw = maxX - minX;
          int lh = maxY - minY;
          if (li > 0) sb.Append(',');
          string lText = _ocrLineTextProp != null ? (_ocrLineTextProp.GetValue(line, null) as string) : "";
          sb.Append("{\"text\":\"");
          AppendEsc(sb, lText);
          sb.Append("\",\"rect\":{\"x\":").Append(minX)
            .Append(",\"y\":").Append(minY)
            .Append(",\"w\":").Append(lw)
            .Append(",\"h\":").Append(lh)
            .Append(",\"centerX\":").Append(minX + (lw / 2))
            .Append(",\"centerY\":").Append(minY + (lh / 2))
            .Append("},\"words\":[").Append(wsb.ToString()).Append("]}");
          li++;
        }
      }
    }
    sb.Append("]}");
    return sb.ToString();
  }

  public static object[] CaptureRegionBmpInMemory(int rx, int ry, int rw, int rh) {
    try {
      SetProcessDPIAware();
      Rectangle screen = Screen.PrimaryScreen.Bounds;
      Rectangle bounds = screen;
      if (rw > 20 && rh > 20) {
        Rectangle req = new Rectangle(rx, ry, rw, rh);
        Rectangle clipped = Rectangle.Intersect(screen, req);
        if (clipped.Width > 20 && clipped.Height > 20) bounds = clipped;
      }
      using (Bitmap full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) {
          g.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
        }
        using (MemoryStream ms = new MemoryStream()) {
          full.Save(ms, ImageFormat.Bmp);
          return new object[] { true, bounds.Left, bounds.Top, bounds.Width, bounds.Height, ms.ToArray() };
        }
      }
    } catch {
      return new object[] { false, 0, 0, 0, 0, new byte[0] };
    }
  }

  // WASAPI Core Audio Peak Meter
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  private class MMDeviceEnumeratorCom { }

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDevice {
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
  }

  [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioMeterInformation {
    int GetPeakValue(out float pfPeak);
  }

  private static IAudioMeterInformation _meterCache = null;

  private static string CmdSpeakerPeak() {
    lock (MeterLock) {
      try {
        if (_meterCache == null) {
          IMMDeviceEnumerator en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
          IMMDevice dev;
          int hr = en.GetDefaultAudioEndpoint(0, 1, out dev);
          if (hr != 0 || dev == null) return "{\"ok\":true,\"peak\":0,\"active\":false}";
          Guid meterId = typeof(IAudioMeterInformation).GUID;
          object obj;
          hr = dev.Activate(ref meterId, 1, IntPtr.Zero, out obj);
          if (hr != 0 || obj == null) return "{\"ok\":true,\"peak\":0,\"active\":false}";
          _meterCache = (IAudioMeterInformation)obj;
        }
        float peak = 0f;
        int phr = _meterCache.GetPeakValue(out peak);
        if (phr != 0) {
          _meterCache = null;
          return "{\"ok\":true,\"peak\":0,\"active\":false}";
        }
        if (peak < 0f || float.IsNaN(peak)) peak = 0f;
        if (peak > 1f) peak = 1f;
        return string.Format(System.Globalization.CultureInfo.InvariantCulture,
          "{{\"ok\":true,\"peak\":{0:F4},\"active\":{1}}}", peak, peak >= 0.04f ? "true" : "false");
      } catch {
        _meterCache = null;
        return "{\"ok\":true,\"peak\":0,\"active\":false}";
      }
    }
  }

  private static string DecodeB64(string[] parts, int idx) {
    if (parts.Length <= idx || string.IsNullOrEmpty(parts[idx])) return "";
    return Encoding.UTF8.GetString(Convert.FromBase64String(parts[idx]));
  }

  public static string ProcessCommandLine(string line) {
    SetProcessDPIAware();
    if (string.IsNullOrEmpty(line)) return null;
    string[] parts = line.Split('\t');
    if (parts.Length < 2) return null;
    string id = parts[0];
    string cmd = parts[1];
    string res;
    try {
      switch (cmd) {
        case "ping":
          res = "{\"ok\":true,\"pong\":true}";
          break;
        case "displays":
          res = CmdDisplays();
          break;
        case "speaker_peak":
          res = CmdSpeakerPeak();
          break;
        case "foreground":
          res = CmdForeground();
          break;
        case "focused_element":
          res = CmdFocusedElement();
          break;
        case "list_windows":
          res = CmdListWindows();
          break;
        case "window_control": {
          string op = DecodeB64(parts, 2);
          string procs = DecodeB64(parts, 3);
          string keys = DecodeB64(parts, 4);
          long hwnd = 0; long.TryParse(DecodeB64(parts, 5), out hwnd);
          res = CmdWindowControl(op, procs, keys, hwnd);
          break;
        }
        case "find_reaction_bar": {
          int rx = 0, ry = 0, rw = 0, rh = 0;
          int.TryParse(DecodeB64(parts, 2), out rx);
          int.TryParse(DecodeB64(parts, 3), out ry);
          int.TryParse(DecodeB64(parts, 4), out rw);
          int.TryParse(DecodeB64(parts, 5), out rh);
          res = CmdFindReactionBar(rx, ry, rw, rh);
          break;
        }
        case "mouse_move": {
          int mx = 0, my = 0;
          int.TryParse(DecodeB64(parts, 2), out mx);
          int.TryParse(DecodeB64(parts, 3), out my);
          res = CmdMoveMouse(mx, my);
          break;
        }
        case "click_at": {
          int x = 0, y = 0, cnt = 1;
          int.TryParse(DecodeB64(parts, 2), out x);
          int.TryParse(DecodeB64(parts, 3), out y);
          string btn = DecodeB64(parts, 4);
          int.TryParse(DecodeB64(parts, 5), out cnt);
          res = CmdClickAt(x, y, btn, cnt);
          break;
        }
        case "drag_at": {
          int x1 = 0, y1 = 0, x2 = 0, y2 = 0, st = 14;
          int.TryParse(DecodeB64(parts, 2), out x1);
          int.TryParse(DecodeB64(parts, 3), out y1);
          int.TryParse(DecodeB64(parts, 4), out x2);
          int.TryParse(DecodeB64(parts, 5), out y2);
          int.TryParse(DecodeB64(parts, 6), out st);
          res = CmdDrag(x1, y1, x2, y2, st);
          break;
        }
        case "scroll": {
          int dy = 0, x = 0, y = 0;
          int.TryParse(DecodeB64(parts, 2), out dy);
          string xs = DecodeB64(parts, 3);
          string ys = DecodeB64(parts, 4);
          bool hasPos = int.TryParse(xs, out x) && int.TryParse(ys, out y);
          res = CmdScroll(dy, x, y, hasPos);
          break;
        }
        case "type_text": {
          string txt = DecodeB64(parts, 2);
          int gap = 15; int.TryParse(DecodeB64(parts, 3), out gap);
          bool shiftNl = DecodeB64(parts, 4) == "1";
          res = CmdTypeText(txt, gap, shiftNl);
          break;
        }
        case "tap_key": {
          string kcombo = DecodeB64(parts, 2);
          int cnt = 1; int.TryParse(DecodeB64(parts, 3), out cnt);
          int kgap = 4; int.TryParse(DecodeB64(parts, 4), out kgap);
          res = CmdTapKey(kcombo, cnt, kgap);
          break;
        }
        case "press_combo": {
          res = CmdPressCombo(DecodeB64(parts, 2));
          break;
        }
        case "release_all": {
          ReleaseAllHeld();
          res = "{\"ok\":true}";
          break;
        }
        case "start_hooks":
          res = StartHooks();
          break;
        case "stop_hooks":
          res = StopHooks();
          break;
        case "snapshot_uia": {
          string app = DecodeB64(parts, 2);
          long hwnd = 0; long.TryParse(DecodeB64(parts, 3), out hwnd);
          bool interactive = DecodeB64(parts, 4) != "0";
          int maxEl = 80; int.TryParse(DecodeB64(parts, 5), out maxEl);
          if (maxEl <= 0) maxEl = 80;
          res = CmdSnapshotUia(app, hwnd, interactive, maxEl);
          break;
        }
        case "act_uia": {
          long hwnd = 0; long.TryParse(DecodeB64(parts, 2), out hwnd);
          string rid = DecodeB64(parts, 3);
          string op = DecodeB64(parts, 4);
          string val = DecodeB64(parts, 5);
          string mode = DecodeB64(parts, 6);
          res = CmdActUia(hwnd, rid, op, val, mode);
          break;
        }
        case "capture_thumb": {
          res = CmdCaptureThumb();
          break;
        }
        case "capture_screen": {
          bool mask = DecodeB64(parts, 2) != "0";
          int maxEdge = 1280; int.TryParse(DecodeB64(parts, 3), out maxEdge);
          int quality = 70; int.TryParse(DecodeB64(parts, 4), out quality);
          res = CmdCaptureScreen(mask, maxEdge, quality);
          break;
        }
        case "capture_grid": {
          bool mask = DecodeB64(parts, 2) != "0";
          int rx = 0; int.TryParse(DecodeB64(parts, 3), out rx);
          int ry = 0; int.TryParse(DecodeB64(parts, 4), out ry);
          int rw = 0; int.TryParse(DecodeB64(parts, 5), out rw);
          int rh = 0; int.TryParse(DecodeB64(parts, 6), out rh);
          int cols = 10; int.TryParse(DecodeB64(parts, 7), out cols);
          int rows = 10; int.TryParse(DecodeB64(parts, 8), out rows);
          int maxEdge = 1024; int.TryParse(DecodeB64(parts, 9), out maxEdge);
          int quality = 72; int.TryParse(DecodeB64(parts, 10), out quality);
          bool incThumb = DecodeB64(parts, 11) != "0";
          res = CmdCaptureGrid(mask, rx, ry, rw, rh, cols, rows, maxEdge, quality, incThumb);
          break;
        }
        case "set_clipboard_files": {
          res = CmdSetClipboardFiles(DecodeB64(parts, 2));
          break;
        }
        case "get_clipboard_files": {
          res = CmdGetClipboardFiles();
          break;
        }
        case "quit":
          StopWorkers();
          return "__RES__\t" + id + "\t{\"ok\":true,\"bye\":true}";
        default:
          res = "{\"ok\":false,\"error\":\"CMD tidak dikenal: " + Esc(cmd) + "\"}";
          break;
      }
    } catch (Exception ex) {
      res = "{\"ok\":false,\"error\":\"" + Esc(ex.Message) + "\"}";
    }
    return "__RES__\t" + id + "\t" + res;
  }
}
