/**
 * Justice King v2.0 — Persistent Windows Native Host (core/nativeHost.js)
 * Adaptasi arsitektur Windows dari walidboulanouar/freefall:
 *   - act/windows.py        (SendInput + OUR_TAG + DPI-aware virtual screen + KEYEVENTF_UNICODE 15ms gap)
 *   - act/interrupt_win.py  (WH_KEYBOARD_LL + WH_MOUSE_LL listen-only, Esc 2x global + User Interrupt)
 *   - capture/displays_win.py (Multi-monitor DPI-aware enumeration)
 *   - capture/gate.py       (Thumbnail grayscale 96x60 langsung di native layer)
 *   - elements.py           (Layered UIAutomation tree + IsPassword detection + re-verify STALE_REF)
 *
 * Mengkompilasi C# (.NET Framework 4.x / C# 5 compatible) SEKALI saat boot.
 * Protokol stdin:  ID\tCMD\tARG1_B64\tARG2_B64...
 * Protokol stdout: __RES__\tID\tJSON   atau   __EVT__\tJSON
 * Tidak ada lagi puluhan spawn powershell.exe per perintah!
 */
'use strict';

const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CSHARP_SOURCE = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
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
  [DllImport("user32.dll")] private static extern bool GetCursorPos(out POINT lpPoint);

  private static readonly object StdoutLock = new object();
  private static readonly object HeldLock = new object();
  private static readonly HashSet<ushort> HeldVks = new HashSet<ushort>();
  private static readonly HashSet<int> ExtendedVks = new HashSet<int>(new int[] {
    0x2D, 0x2E, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0x90, 0x2C, 0x91, 0x5B, 0x5C, 0xA3, 0xA5
  });
  private static readonly Dictionary<string, ushort> VkMap = BuildVkMap();
  private static readonly Stopwatch Clock = Stopwatch.StartNew();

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
    m["'"] = 0xDE; m[";"] = 0xBA; m["\\\\"] = 0xDC; m[","] = 0xBC; m["/"] = 0xBF;
    m["."] = 0xBE; m["\`"] = 0xC0;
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

  private static void EmitLine(string line) {
    lock (StdoutLock) {
      Console.WriteLine(line);
      Console.Out.Flush();
    }
  }

  private static void EmitEvent(string json) {
    EmitLine("__EVT__\\t" + json);
  }

  private static string Esc(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    StringBuilder sb = new StringBuilder(s.Length + 8);
    for (int i = 0; i < s.Length; i++) {
      char c = s[i];
      if (c == '\\\\') sb.Append("\\\\\\\\");
      else if (c == '"') sb.Append("\\\\\\"");
      else if (c == '\\b') sb.Append("\\\\b");
      else if (c == '\\f') sb.Append("\\\\f");
      else if (c == '\\n') sb.Append("\\\\n");
      else if (c == '\\r') sb.Append("\\\\r");
      else if (c == '\\t') sb.Append("\\\\t");
      else if (c < ' ') sb.Append("\\\\u" + ((int)c).ToString("x4"));
      else sb.Append(c);
    }
    return sb.ToString();
  }

  private static string RectJson(int x, int y, int w, int h) {
    int cx = x + (w / 2);
    int cy = y + (h / 2);
    return string.Format("{{\\"x\\":{0},\\"y\\":{1},\\"w\\":{2},\\"h\\":{3},\\"centerX\\":{4},\\"centerY\\":{5}}}", x, y, w, h, cx, cy);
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
      try { procName = Process.GetProcessById((int)pid).ProcessName; } catch {}
    }
  }

  private static string RunOnInputDesktop(Func<string> work) {
    string output = "";
    Exception err = null;
    Thread t = new Thread(() => {
      IntPtr hDesk = IntPtr.Zero;
      try {
        hDesk = OpenInputDesktop(0, false, 0x01FF);
        if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
        output = work();
      } catch (Exception ex) {
        err = ex;
      } finally {
        if (hDesk != IntPtr.Zero) {
          try { CloseDesktop(hDesk); } catch {}
        }
      }
    });
    t.SetApartmentState(ApartmentState.STA);
    t.Start();
    t.Join();
    if (err != null) return "{\\"ok\\":false,\\"error\\":\\"" + Esc(err.Message) + "\\"}";
    return output;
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
              EmitEvent("{\\"type\\":\\"killswitch\\",\\"reason\\":\\"Esc ditekan 2 kali\\"}");
            } else {
              _lastEscMs = now;
            }
          } else if (_agentActing) {
            EmitEvent("{\\"type\\":\\"user_input\\",\\"kind\\":\\"key_down\\",\\"vk\\":" + info.vkCode + "}");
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
          EmitEvent("{\\"type\\":\\"user_input\\",\\"kind\\":\\"" + kind + "\\",\\"x\\":" + info.pt.X + ",\\"y\\":" + info.pt.Y + "}");
        }
      }
    }
    return CallNextHookEx(_msHook, nCode, wParam, lParam);
  }

  private static string StartHooks() {
    if (_hooksRunning) return "{\\"ok\\":true,\\"alreadyRunning\\":true}";
    ManualResetEvent ready = new ManualResetEvent(false);
    _kbProc = new LowLevelHookProc(KbHookCallback);
    _msProc = new LowLevelHookProc(MsHookCallback);
    _hookThread = new Thread(() => {
      _hookThreadId = GetCurrentThreadId();
      IntPtr hMod = GetModuleHandleW(null);
      _kbHook = SetWindowsHookExW(WH_KEYBOARD_LL, _kbProc, hMod, 0);
      _msHook = SetWindowsHookExW(WH_MOUSE_LL, _msProc, hMod, 0);
      _hooksRunning = (_kbHook != IntPtr.Zero);
      ready.Set();
      Application.Run();
      if (_kbHook != IntPtr.Zero) { UnhookWindowsHookEx(_kbHook); _kbHook = IntPtr.Zero; }
      if (_msHook != IntPtr.Zero) { UnhookWindowsHookEx(_msHook); _msHook = IntPtr.Zero; }
      _hooksRunning = false;
    });
    _hookThread.IsBackground = true;
    _hookThread.SetApartmentState(ApartmentState.STA);
    _hookThread.Start();
    ready.WaitOne(1500);
    return string.Format("{{\\"ok\\":{0},\\"kbHook\\":{1},\\"msHook\\":{2}}}",
      _hooksRunning ? "true" : "false",
      _kbHook != IntPtr.Zero ? "true" : "false",
      _msHook != IntPtr.Zero ? "true" : "false");
  }

  private static string StopHooks() {
    if (_hookThreadId != 0) {
      PostThreadMessageW(_hookThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
      _hookThreadId = 0;
    }
    return "{\\"ok\\":true}";
  }

  private static void ReleaseAllHeld() {
    List<INPUT> ups = new List<INPUT>();
    lock (HeldLock) {
      foreach (ushort vk in HeldVks) {
        ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
        uint flags = KEYEVENTF_KEYUP | (ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
        ups.Add(KeyInput(vk, scan, flags));
      }
      HeldVks.Clear();
    }
    if (ups.Count > 0) DispatchInputs(ups.ToArray());
    // Lepas modifier umum bila masih tertekan
    ushort[] mods = new ushort[] { 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C };
    List<INPUT> modUps = new List<INPUT>();
    foreach (ushort vk in mods) {
      ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
      uint flags = KEYEVENTF_KEYUP | (ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
      modUps.Add(KeyInput(vk, scan, flags));
    }
    DispatchInputs(modUps.ToArray());
  }

  private static string CmdDisplays() {
    SetProcessDPIAware();
    List<string> items = new List<string>();
    int idx = 0;
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr hMon, IntPtr hdc, ref RECT clip, IntPtr data) => {
      MONITORINFOEXW info = new MONITORINFOEXW();
      info.cbSize = Marshal.SizeOf(typeof(MONITORINFOEXW));
      if (GetMonitorInfoW(hMon, ref info)) {
        idx++;
        bool primary = (info.dwFlags & 1) != 0;
        int w = info.rcMonitor.Right - info.rcMonitor.Left;
        int h = info.rcMonitor.Bottom - info.rcMonitor.Top;
        items.Add(string.Format("{{\\"id\\":{0},\\"device\\":\\"{1}\\",\\"primary\\":{2},\\"rect\\":{3}}}",
          idx, Esc(info.szDevice), primary ? "true" : "false", RectJson(info.rcMonitor.Left, info.rcMonitor.Top, w, h)));
      }
      return true;
    }, IntPtr.Zero);
    return "{\\"ok\\":true,\\"displays\\":[" + string.Join(",", items.ToArray()) + "]}";
  }

  private static string CmdForeground() {
    return RunOnInputDesktop(() => {
      IntPtr h = GetForegroundWindow();
      string pn, wt; RECT rc;
      GetWinMeta(h, out pn, out wt, out rc);
      return string.Format("{{\\"ok\\":true,\\"hwnd\\":{0},\\"processName\\":\\"{1}\\",\\"windowTitle\\":\\"{2}\\",\\"rect\\":{3}}}",
        h.ToInt64(), Esc(pn), Esc(wt), RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
    });
  }

  private static string CmdListWindows() {
    return RunOnInputDesktop(() => {
      List<string> list = new List<string>();
      EnumWindows((h, l) => {
        if (!IsWindowVisible(h)) return true;
        string pn, wt; RECT rc;
        GetWinMeta(h, out pn, out wt, out rc);
        if (string.IsNullOrEmpty(wt)) return true;
        int w = rc.Right - rc.Left;
        int ht = rc.Bottom - rc.Top;
        if (w < 60 || ht < 40) return true;
        list.Add(string.Format("{{\\"hwnd\\":{0},\\"processName\\":\\"{1}\\",\\"windowTitle\\":\\"{2}\\",\\"minimized\\":{3},\\"rect\\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), IsIconic(h) ? "true" : "false", RectJson(rc.Left, rc.Top, w, ht)));
        return list.Count < 80;
      }, IntPtr.Zero);
      return "{\\"ok\\":true,\\"windows\\":[" + string.Join(",", list.ToArray()) + "]}";
    });
  }

  private static IntPtr FindWindowHandle(string procsCsv, string keywordsCsv) {
    string[] procs = string.IsNullOrEmpty(procsCsv) ? new string[0] : procsCsv.Split(',');
    string[] keys = string.IsNullOrEmpty(keywordsCsv) ? new string[0] : keywordsCsv.Split(',');
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      string pn, wt; RECT rc;
      GetWinMeta(h, out pn, out wt, out rc);
      if (string.IsNullOrEmpty(pn) && string.IsNullOrEmpty(wt)) return true;
      for (int i = 0; i < procs.Length; i++) {
        string p = procs[i].Trim();
        if (p.Length > 0 && string.Equals(pn, p, StringComparison.OrdinalIgnoreCase)) {
          // Untuk chrome/msedge, wajib cek keyword judul jika ada
          if (keys.Length > 0 && (p.Equals("chrome", StringComparison.OrdinalIgnoreCase) || p.Equals("msedge", StringComparison.OrdinalIgnoreCase) || p.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase))) {
            continue;
          }
          found = h;
          return false;
        }
      }
      for (int i = 0; i < keys.Length; i++) {
        string k = keys[i].Trim();
        if (k.Length > 0 && wt.IndexOf(k, StringComparison.OrdinalIgnoreCase) >= 0) {
          found = h;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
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
        return "{\\"ok\\":false,\\"error\\":\\"Jendela target tidak ditemukan.\\"}";
      }
      string pn, wt; RECT rc;
      GetWinMeta(h, out pn, out wt, out rc);
      string action = (op ?? "").ToLowerInvariant();
      if (action == "minimize") {
        ShowWindow(h, SW_MINIMIZE);
        Thread.Sleep(120);
        return string.Format("{{\\"ok\\":true,\\"op\\":\\"minimize\\",\\"hwnd\\":{0},\\"processName\\":\\"{1}\\",\\"windowTitle\\":\\"{2}\\",\\"verified\\":{3},\\"rect\\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), IsIconic(h) ? "true" : "false", RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      } else if (action == "maximize") {
        ShowWindow(h, SW_MAXIMIZE);
        SetForegroundWindow(h);
        Thread.Sleep(120);
        GetWindowRect(h, out rc);
        return string.Format("{{\\"ok\\":true,\\"op\\":\\"maximize\\",\\"hwnd\\":{0},\\"processName\\":\\"{1}\\",\\"windowTitle\\":\\"{2}\\",\\"verified\\":true,\\"rect\\":{3}}}",
          h.ToInt64(), Esc(pn), Esc(wt), RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      } else if (action == "focus" || action == "restore") {
        if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
        // Bypass Windows Foreground Lock dari background process dengan AttachThreadInput + Alt-tap ringan bertag OUR_TAG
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
        Thread.Sleep(110);
        GetWindowRect(h, out rc);
        bool isFg = (GetForegroundWindow() == h);
        return string.Format("{{\\"ok\\":true,\\"op\\":\\"focus\\",\\"hwnd\\":{0},\\"processName\\":\\"{1}\\",\\"windowTitle\\":\\"{2}\\",\\"verified\\":{3},\\"rect\\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), isFg ? "true" : "false", RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      } else if (action == "close") {
        PostMessageW(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        Thread.Sleep(280);
        bool stillOpen = IsWindow(h) && IsWindowVisible(h);
        return string.Format("{{\\"ok\\":true,\\"op\\":\\"close\\",\\"hwnd\\":{0},\\"processName\\":\\"{1}\\",\\"windowTitle\\":\\"{2}\\",\\"verified\\":{3},\\"rect\\":{4}}}",
          h.ToInt64(), Esc(pn), Esc(wt), (!stillOpen) ? "true" : "false", RectJson(rc.Left, rc.Top, rc.Right - rc.Left, rc.Bottom - rc.Top));
      }
      return "{\\"ok\\":false,\\"error\\":\\"Operasi jendela tidak dikenal: " + Esc(action) + "\\"}";
    });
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
      Thread.Sleep(25);
      int clicks = Math.Max(1, Math.Min(3, count));
      for (int i = 0; i < clicks; i++) {
        ok = ok && DispatchInputs(new INPUT[] { MouseFlag(down, 0), MouseFlag(up, 0) });
        if (i + 1 < clicks) Thread.Sleep(45);
      }
      return string.Format("{{\\"ok\\":{0},\\"x\\":{1},\\"y\\":{2},\\"button\\":\\"{3}\\",\\"clicks\\":{4}}}",
        ok ? "true" : "false", x, y, Esc(btn), clicks);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdScroll(int deltaY, int x, int y, bool hasPos) {
    SetProcessDPIAware();
    _agentActing = true;
    try {
      List<INPUT> arr = new List<INPUT>();
      if (hasPos) arr.Add(MouseAbsMove(x, y));
      arr.Add(MouseFlag(MOUSEEVENTF_WHEEL, unchecked((uint)deltaY)));
      bool ok = DispatchInputs(arr.ToArray());
      return string.Format("{{\\"ok\\":{0},\\"deltaY\\":{1}}}", ok ? "true" : "false", deltaY);
    } finally {
      _agentActing = false;
    }
  }

  private static string CmdTypeText(string text, int gapMs) {
    if (text == null) text = "";
    if (text.Length > 1000) {
      return "{\\"ok\\":false,\\"error\\":\\"Teks melebihi batas aman 1000 karakter.\\"}";
    }
    int gap = Math.Max(0, Math.Min(50, gapMs));
    _agentActing = true;
    try {
      for (int i = 0; i < text.Length; i++) {
        char ch = text[i];
        if (ch == '\\r') continue;
        if (ch == '\\n') {
          DispatchInputs(new INPUT[] {
            KeyInput(0x0D, 0x1C, 0),
            KeyInput(0x0D, 0x1C, KEYEVENTF_KEYUP)
          });
        } else {
          DispatchInputs(new INPUT[] {
            KeyInput(0, (ushort)ch, KEYEVENTF_UNICODE),
            KeyInput(0, (ushort)ch, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)
          });
        }
        if (gap > 0) Thread.Sleep(gap);
      }
      return string.Format("{{\\"ok\\":true,\\"chars\\":{0}}}", text.Length);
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
      else return "{\\"ok\\":false,\\"error\\":\\"Tombol tidak dikenal: " + Esc(p) + "\\"}";
    }
    if (vks.Count == 0) return "{\\"ok\\":false,\\"error\\":\\"Kombinasi tombol kosong.\\"}";

    _agentActing = true;
    try {
      bool ok = true;
      for (int i = 0; i < vks.Count; i++) {
        ushort vk = vks[i];
        ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
        uint flags = ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u;
        lock (HeldLock) { HeldVks.Add(vk); }
        ok = ok && DispatchInputs(new INPUT[] { KeyInput(vk, scan, flags) });
        Thread.Sleep(15);
      }
      Thread.Sleep(25);
      for (int i = vks.Count - 1; i >= 0; i--) {
        ushort vk = vks[i];
        ushort scan = (ushort)(MapVirtualKeyW(vk, 0) & 0xFF);
        uint flags = KEYEVENTF_KEYUP | (ExtendedVks.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
        ok = ok && DispatchInputs(new INPUT[] { KeyInput(vk, scan, flags) });
        lock (HeldLock) { HeldVks.Remove(vk); }
        Thread.Sleep(10);
      }
      return string.Format("{{\\"ok\\":{0},\\"combo\\":\\"{1}\\"}}", ok ? "true" : "false", Esc(combo));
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
           role == "hyperlink" || role == "checkbox" || role == "radiobutton" ||
           role == "combobox" || role == "listitem" || role == "document" || role == "splitbutton";
  }

  private static string DetectLayer(AutomationElement el, string currentLayer) {
    string r = RoleOf(el);
    if (r == "window") {
      try {
        object isModal = el.GetCurrentPropertyValue(WindowPattern.IsModalProperty, true);
        if (isModal is bool && (bool)isModal) return "dialog";
      } catch {}
    }
    if (r == "menu") return "menu";
    if (r == "toolbar") return "toolbar";
    if (r == "pane") {
      string cn = "";
      try { cn = (el.Current.ClassName ?? "").ToLowerInvariant(); } catch {}
      if (cn.Contains("dialog") || cn.Contains("modal")) return "dialog";
      if (cn.Contains("popup") || cn.Contains("popover")) return "popover";
    }
    return currentLayer;
  }

  private static string PatternsOf(AutomationElement el) {
    List<string> p = new List<string>();
    try {
      AutomationPattern[] arr = el.GetSupportedPatterns();
      for (int i = 0; i < arr.Length; i++) {
        string name = arr[i].ProgrammaticName.Replace("PatternIdentifiers.Pattern", "");
        if (name == "Invoke" || name == "Value" || name == "Toggle" || name == "SelectionItem" || name == "ExpandCollapse") {
          p.Add("\\"" + name + "\\"");
        }
      }
    } catch {}
    return "[" + string.Join(",", p.ToArray()) + "]";
  }

  private static string RuntimeIdStr(AutomationElement el) {
    try {
      int[] rid = el.GetRuntimeId();
      if (rid == null || rid.Length == 0) return "";
      StringBuilder sb = new StringBuilder();
      for (int i = 0; i < rid.Length; i++) {
        if (i > 0) sb.Append(".");
        sb.Append(rid[i]);
      }
      return sb.ToString();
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
        return "{\\"ok\\":false,\\"error\\":\\"Jendela target tidak ditemukan untuk snapshot UIA.\\"}";
      }
      string pn, wt; RECT wr;
      GetWinMeta(h, out pn, out wt, out wr);
      AutomationElement root = AutomationElement.FromHandle(h);
      if (root == null) return "{\\"ok\\":false,\\"error\\":\\"Tidak bisa membaca root UIAutomation.\\"}";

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

      List<string> results = new List<string>();
      Queue<KeyValuePair<AutomationElement, string>> q = new Queue<KeyValuePair<AutomationElement, string>>();
      q.Enqueue(new KeyValuePair<AutomationElement, string>(root, "content"));
      int scanned = 0;
      int maxNodes = Math.Max(120, maxElements * 8);
      Stopwatch sw = Stopwatch.StartNew();
      long budgetMs = 2200;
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
              if (keep && !offscreen && !double.IsInfinity(b.Width) && b.Width > 2 && b.Height > 2 && (name.Length > 0 || aid.Length > 0 || isPwd || role == "edit")) {
                string val = "";
                if (!isPwd && role == "edit") {
                  try {
                    object vp;
                    if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) {
                      val = ((ValuePattern)vp).Current.Value ?? "";
                    }
                  } catch {}
                }
                results.Add(string.Format(
                  "{{\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"value\\":\\"{2}\\",\\"help\\":\\"{3}\\",\\"automationId\\":\\"{4}\\",\\"className\\":\\"{5}\\",\\"layer\\":\\"{6}\\",\\"isPassword\\":{7},\\"enabled\\":{8},\\"offscreen\\":false,\\"patterns\\":{9},\\"runtimeId\\":\\"{10}\\",\\"rect\\":{11}}}",
                  Esc(role), Esc(name), Esc(val), Esc(help), Esc(aid), Esc(cn), Esc(layer),
                  isPwd ? "true" : "false", enabled ? "true" : "false",
                  "[]", Esc(RuntimeIdStr(el)),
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
        "{{\\"ok\\":true,\\"hwnd\\":{0},\\"processName\\":\\"{1}\\",\\"windowTitle\\":\\"{2}\\",\\"scannedNodes\\":{3},\\"truncated\\":{4},\\"windowRect\\":{5},\\"elements\\":[{6}]}}",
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
      if (h == IntPtr.Zero || !IsWindow(h)) return "{\\"ok\\":false,\\"code\\":\\"STALE_REF\\",\\"error\\":\\"Jendela target sudah ditutup.\\"}";
      AutomationElement root = AutomationElement.FromHandle(h);
      if (root == null) return "{\\"ok\\":false,\\"code\\":\\"STALE_REF\\",\\"error\\":\\"Root UIA tidak tersedia.\\"}";
      AutomationElement el = FindByRuntimeId(root, runtimeId);
      if (el == null) return "{\\"ok\\":false,\\"code\\":\\"STALE_REF\\",\\"error\\":\\"Elemen sudah berubah atau tidak ditemukan lagi.\\"}";

      string role = RoleOf(el);
      string name = "";
      Rect b = Rect.Empty;
      try { name = el.Current.Name ?? ""; b = el.Current.BoundingRectangle; } catch {}
      int cx = double.IsInfinity(b.Width) ? 0 : (int)Math.Round(b.Left + b.Width / 2.0);
      int cy = double.IsInfinity(b.Height) ? 0 : (int)Math.Round(b.Top + b.Height / 2.0);
      string act = (op ?? "invoke").ToLowerInvariant();
      string execMode = (mode ?? "headless").ToLowerInvariant();

      object pat;
      if (execMode == "headless") {
        if (act == "set_value" || act == "type") {
          if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat)) {
            ((ValuePattern)pat).SetValue(value ?? "");
            return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headless\\",\\"pattern\\":\\"ValuePattern\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        } else if (act == "toggle") {
          if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) {
            ((TogglePattern)pat).Toggle();
            return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headless\\",\\"pattern\\":\\"TogglePattern\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        } else if (act == "select") {
          if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) {
            ((SelectionItemPattern)pat).Select();
            return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headless\\",\\"pattern\\":\\"SelectionItemPattern\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        } else if (act == "focus") {
          el.SetFocus();
          return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headless\\",\\"pattern\\":\\"SetFocus\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
            Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
        } else {
          if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) {
            ((InvokePattern)pat).Invoke();
            return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headless\\",\\"pattern\\":\\"InvokePattern\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
          if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) {
            ((SelectionItemPattern)pat).Select();
            return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headless\\",\\"pattern\\":\\"SelectionItemPattern\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
          if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) {
            ((TogglePattern)pat).Toggle();
            return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headless\\",\\"pattern\\":\\"TogglePattern\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
              Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
          }
        }
      }

      // Fallback ke koordinat rect elemen nyata (bukan tebak tengah layar!)
      if (b.Width > 0 && b.Height > 0 && !double.IsInfinity(b.Width)) {
        SetForegroundWindow(h);
        Thread.Sleep(60);
        CmdClickAt(cx, cy, "left", 1);
        if ((act == "type" || act == "set_value") && !string.IsNullOrEmpty(value)) {
          Thread.Sleep(40);
          CmdTypeText(value, 15);
        }
        return string.Format("{{\\"ok\\":true,\\"mode\\":\\"headed\\",\\"pattern\\":\\"BoundingRectClick\\",\\"role\\":\\"{0}\\",\\"name\\":\\"{1}\\",\\"rect\\":{2}}}",
          Esc(role), Esc(name), RectJson((int)b.Left, (int)b.Top, (int)b.Width, (int)b.Height));
      }

      return "{\\"ok\\":false,\\"error\\":\\"Elemen tidak mendukung pola UIA maupun koordinat klik.\\"}";
    });
  }

  private static ImageCodecInfo GetJpegEncoder() {
    ImageCodecInfo[] codecs = ImageCodecInfo.GetImageEncoders();
    for (int i = 0; i < codecs.Length; i++) {
      if (codecs[i].FormatID == ImageFormat.Jpeg.Guid) return codecs[i];
    }
    return null;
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

          // Best-effort Password Field Masking dengan time budget ketat (<180ms)
          // Cek elemen fokus dulu (paling kritis), lalu scan dangkal terbatas bila masih ada waktu.
          if (maskPasswords) {
            try {
              Stopwatch psw = Stopwatch.StartNew();
              AutomationElement focused = AutomationElement.FocusedElement;
              if (focused != null && focused.Current.IsPassword) {
                Rect pr = focused.Current.BoundingRectangle;
                if (!double.IsInfinity(pr.Width) && pr.Width > 0 && pr.Height > 0) {
                  g.FillRectangle(Brushes.Black, (int)pr.Left - bounds.Left - 2, (int)pr.Top - bounds.Top - 2, (int)pr.Width + 4, (int)pr.Height + 4);
                }
              }
              if (fg != IntPtr.Zero && psw.ElapsedMilliseconds < 120) {
                AutomationElement root = AutomationElement.FromHandle(fg);
                if (root != null) {
                  Queue<AutomationElement> pq = new Queue<AutomationElement>();
                  pq.Enqueue(root);
                  TreeWalker tw = TreeWalker.ControlViewWalker;
                  int pscan = 0;
                  while (pq.Count > 0 && pscan < 60 && psw.ElapsedMilliseconds < 180) {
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
                      while (c != null && kc < 12 && psw.ElapsedMilliseconds < 180) {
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
        }

        // Buat thumbnail grayscale 96x60 untuk ChangeGate
        byte[] thumb = new byte[96 * 60];
        using (Bitmap th = new Bitmap(96, 60, PixelFormat.Format24bppRgb)) {
          using (Graphics tg = Graphics.FromImage(th)) {
            tg.InterpolationMode = InterpolationMode.Bilinear;
            tg.DrawImage(full, 0, 0, 96, 60);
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

        // Downscale proporsional bila > maxEdge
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

        byte[] jpgBytes;
        using (MemoryStream ms = new MemoryStream()) {
          ImageCodecInfo enc = GetJpegEncoder();
          if (enc != null) {
            EncoderParameters ep = new EncoderParameters(1);
            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(30, Math.Min(95, quality)));
            toEncode.Save(ms, enc, ep);
          } else {
            toEncode.Save(ms, ImageFormat.Jpeg);
          }
          jpgBytes = ms.ToArray();
        }
        if (scaled != null) scaled.Dispose();

        return string.Format(
          "{{\\"ok\\":true,\\"width\\":{0},\\"height\\":{1},\\"screenWidth\\":{2},\\"screenHeight\\":{3},\\"processName\\":\\"{4}\\",\\"windowTitle\\":\\"{5}\\",\\"thumbB64\\":\\"{6}\\",\\"imageB64\\":\\"{7}\\"}}",
          outW, outH, bounds.Width, bounds.Height, Esc(pn), Esc(wt),
          Convert.ToBase64String(thumb),
          Convert.ToBase64String(jpgBytes)
        );
      }
    });
  }

  public static string SaveScreenPng(string outPath) {
    return RunOnInputDesktop(() => {
      SetProcessDPIAware();
      Rectangle bounds = Screen.PrimaryScreen.Bounds;
      using (Bitmap full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) {
          g.CopyFromScreen(bounds.Location, System.Drawing.Point.Empty, bounds.Size);
        }
        full.Save(outPath, ImageFormat.Png);
      }
      return string.Format("{{\\"ok\\":true,\\"left\\":{0},\\"top\\":{1},\\"width\\":{2},\\"height\\":{3}}}",
        bounds.Left, bounds.Top, bounds.Width, bounds.Height);
    });
  }

  // WASAPI Core Audio Peak Meter (deteksi apakah speaker Windows sedang memutar YouTube/musik)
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
    try {
      if (_meterCache == null) {
        IMMDeviceEnumerator en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
        IMMDevice dev;
        int hr = en.GetDefaultAudioEndpoint(0, 1, out dev); // eRender=0, eMultimedia=1
        if (hr != 0 || dev == null) return "{\\"ok\\":true,\\"peak\\":0,\\"active\\":false}";
        Guid meterId = typeof(IAudioMeterInformation).GUID;
        object obj;
        hr = dev.Activate(ref meterId, 1, IntPtr.Zero, out obj);
        if (hr != 0 || obj == null) return "{\\"ok\\":true,\\"peak\\":0,\\"active\\":false}";
        _meterCache = (IAudioMeterInformation)obj;
      }
      float peak = 0f;
      int phr = _meterCache.GetPeakValue(out peak);
      if (phr != 0) {
        _meterCache = null;
        return "{\\"ok\\":true,\\"peak\\":0,\\"active\\":false}";
      }
      if (peak < 0f || float.IsNaN(peak)) peak = 0f;
      if (peak > 1f) peak = 1f;
      return string.Format(System.Globalization.CultureInfo.InvariantCulture,
        "{{\\"ok\\":true,\\"peak\\":{0:F4},\\"active\\":{1}}}", peak, peak >= 0.015f ? "true" : "false");
    } catch {
      _meterCache = null;
      return "{\\"ok\\":true,\\"peak\\":0,\\"active\\":false}";
    }
  }

  private static string DecodeB64(string[] parts, int idx) {
    if (parts.Length <= idx || string.IsNullOrEmpty(parts[idx])) return "";
    return Encoding.UTF8.GetString(Convert.FromBase64String(parts[idx]));
  }

  public static string ProcessCommandLine(string line) {
    SetProcessDPIAware();
    if (string.IsNullOrEmpty(line)) return null;
    string[] parts = line.Split('\\t');
    if (parts.Length < 2) return null;
    string id = parts[0];
    string cmd = parts[1];
    string res;
    try {
      switch (cmd) {
        case "ping":
          res = "{\\"ok\\":true,\\"pong\\":true}";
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
        case "click_at": {
          int x = 0, y = 0, cnt = 1;
          int.TryParse(DecodeB64(parts, 2), out x);
          int.TryParse(DecodeB64(parts, 3), out y);
          string btn = DecodeB64(parts, 4);
          int.TryParse(DecodeB64(parts, 5), out cnt);
          res = CmdClickAt(x, y, btn, cnt);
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
          res = CmdTypeText(txt, gap);
          break;
        }
        case "press_combo": {
          res = CmdPressCombo(DecodeB64(parts, 2));
          break;
        }
        case "release_all": {
          ReleaseAllHeld();
          res = "{\\"ok\\":true}";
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
        case "capture_screen": {
          bool mask = DecodeB64(parts, 2) != "0";
          int maxEdge = 1280; int.TryParse(DecodeB64(parts, 3), out maxEdge);
          int quality = 70; int.TryParse(DecodeB64(parts, 4), out quality);
          res = CmdCaptureScreen(mask, maxEdge, quality);
          break;
        }
        case "quit":
          StopHooks();
          return "__RES__\\t" + id + "\\t{\\"ok\\":true,\\"bye\\":true}";
        default:
          res = "{\\"ok\\":false,\\"error\\":\\"CMD tidak dikenal: " + Esc(cmd) + "\\"}";
          break;
      }
    } catch (Exception ex) {
      res = "{\\"ok\\":false,\\"error\\":\\"" + Esc(ex.Message) + "\\"}";
    }
    return "__RES__\\t" + id + "\\t" + res;
  }

  public static void RunLoop() {
    SetProcessDPIAware();
    EmitLine("__READY__");
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      string outLine = ProcessCommandLine(line);
      if (outLine != null) EmitLine(outLine);
      if (line.Contains("\\tquit")) break;
    }
    StopHooks();
  }
}
`;

function writeBootstrapFile() {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Windows.Forms,System.Drawing,System.Runtime.WindowsRuntime',
    '$script:OcrInitErr = ""',
    'try {',
    '  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Storage.FileAccessMode, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $script:AsTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 } | Select-Object -First 1)',
    '  if ($null -eq $script:AsTaskGeneric) { throw "AsTask generic tidak ditemukan" }',
    '  function Wait-WinRt($op, $type) { $m = $script:AsTaskGeneric.MakeGenericMethod($type); $t = $m.Invoke($null, @($op)); $t.Wait(); return $t.Result }',
    '  $script:OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
    '  if ($null -eq $script:OcrEngine) { $script:OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language("en-US"))) }',
    '} catch { $script:OcrEngine = $null; $script:OcrInitErr = $_.Exception.Message }',
    'function Invoke-LocalOcrScan {',
    '  if ($null -eq $script:OcrEngine) { return (@{ ok = $false; error = ("Windows.Media.Ocr tidak tersedia: " + $script:OcrInitErr) } | ConvertTo-Json -Compress) }',
    '  $tmpPng = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "justice-ocr-" + $PID + "-" + ([guid]::NewGuid().ToString("N")) + ".png")',
    '  try {',
    '    $metaJson = [JusticeNativeEngine]::SaveScreenPng($tmpPng)',
    '    $meta = $metaJson | ConvertFrom-Json',
    '    if (-not $meta.ok) { return $metaJson }',
    '    $file = Wait-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($tmpPng)) ([Windows.Storage.StorageFile])',
    '    $stream = Wait-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
    '    $decoder = Wait-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
    '    $bitmap = Wait-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
    '    $ocrRes = Wait-WinRt ($script:OcrEngine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
    '    $stream.Dispose()',
    '    $ox = [int]$meta.left; $oy = [int]$meta.top',
    '    $linesArr = @()',
    '    foreach ($line in $ocrRes.Lines) {',
    '      $wordsArr = @(); $minX = 999999; $minY = 999999; $maxX = -999999; $maxY = -999999',
    '      foreach ($w in $line.Words) {',
    '        $r = $w.BoundingRect',
    '        $wx = [int][Math]::Round($r.X) + $ox; $wy = [int][Math]::Round($r.Y) + $oy',
    '        $ww = [int][Math]::Round($r.Width); $wh = [int][Math]::Round($r.Height)',
    '        if ($wx -lt $minX) { $minX = $wx }; if ($wy -lt $minY) { $minY = $wy }',
    '        if (($wx + $ww) -gt $maxX) { $maxX = $wx + $ww }; if (($wy + $wh) -gt $maxY) { $maxY = $wy + $wh }',
    '        $wordsArr += @{ text = $w.Text; rect = @{ x = $wx; y = $wy; w = $ww; h = $wh; centerX = [int]($wx + $ww/2); centerY = [int]($wy + $wh/2) } }',
    '      }',
    '      if ($wordsArr.Count -gt 0) {',
    '        $lw = $maxX - $minX; $lh = $maxY - $minY',
    '        $linesArr += @{ text = $line.Text; rect = @{ x = $minX; y = $minY; w = $lw; h = $lh; centerX = [int]($minX + $lw/2); centerY = [int]($minY + $lh/2) }; words = $wordsArr }',
    '      }',
    '    }',
    '    return (@{ ok = $true; width = $meta.width; height = $meta.height; lines = $linesArr } | ConvertTo-Json -Depth 6 -Compress)',
    '  } catch {',
    '    return (@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress)',
    '  } finally {',
    '    Remove-Item -LiteralPath $tmpPng -Force -ErrorAction SilentlyContinue',
    '  }',
    '}',
    "$cs = @'\n" + CSHARP_SOURCE + "\n'@",
    'Add-Type -TypeDefinition $cs -ReferencedAssemblies @("UIAutomationClient","UIAutomationTypes","WindowsBase","System.Windows.Forms","System.Drawing","System")',
    '[Console]::WriteLine("__READY__")',
    '[Console]::Out.Flush()',
    'while ($null -ne ($inLine = [Console]::In.ReadLine())) {',
    '  if ($inLine.Length -eq 0) { continue }',
    '  $p = $inLine.Split("`t")',
    '  if ($p.Length -ge 2 -and $p[1] -eq "ocr_scan") {',
    '    $outJson = Invoke-LocalOcrScan',
    '    [Console]::WriteLine("__RES__`t" + $p[0] + "`t" + $outJson)',
    '    [Console]::Out.Flush()',
    '  } else {',
    '    $outLine = [JusticeNativeEngine]::ProcessCommandLine($inLine)',
    '    if ($null -ne $outLine) {',
    '      [Console]::WriteLine($outLine)',
    '      [Console]::Out.Flush()',
    '      if ($p.Length -ge 2 -and $p[1] -eq "quit") { break }',
    '    }',
    '  }',
    '}'
  ].join('\n');
  const tmpFile = path.join(os.tmpdir(), `justice-native-host-${process.pid}.ps1`);
  fs.writeFileSync(tmpFile, script, 'utf8');
  return tmpFile;
}

function b64Arg(val) {
  return Buffer.from(String(val === undefined || val === null ? '' : val), 'utf8').toString('base64');
}

class NativeHost extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.tmpScript = null;
    this.ready = false;
    this.bootPromise = null;
    this.seq = 0;
    this.pending = new Map();
    this.stdoutBuf = '';
    this.lastBootMs = 0;
    this.lastError = null;
    this.hooksActive = false;
  }

  _cleanupTempFile() {
    if (this.tmpScript) {
      try { fs.unlinkSync(this.tmpScript); } catch (_) {}
      this.tmpScript = null;
    }
  }

  async ensureStarted() {
    if (this.ready && this.proc && !this.proc.killed) return true;
    if (this.bootPromise) return this.bootPromise;

    this.bootPromise = new Promise((resolve, reject) => {
      const startedAt = Date.now();
      let tmpFile;
      try {
        tmpFile = writeBootstrapFile();
        this.tmpScript = tmpFile;
      } catch (err) {
        this.bootPromise = null;
        return reject(err);
      }

      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        this.ready = false;
        this.bootPromise = null;
        this.lastError = err.message || String(err);
        this._cleanupTempFile();
        reject(err);
      };

      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', tmpFile],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
      );
      this.proc = child;
      this.stdoutBuf = '';

      let stderrAcc = '';
      const bootTimer = setTimeout(() => {
        fail(new Error('Timeout booting NativeHost C# daemon (>18s).'));
        try { child.kill(); } catch (_) {}
      }, 18000);

      child.stdout.on('data', (chunk) => {
        this.stdoutBuf += chunk.toString('utf8');
        let idx;
        while ((idx = this.stdoutBuf.indexOf('\n')) !== -1) {
          const line = this.stdoutBuf.slice(0, idx).replace(/\r$/, '');
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
          if (!line) continue;

          if (line === '__READY__') {
            clearTimeout(bootTimer);
            this.ready = true;
            this.lastBootMs = Date.now() - startedAt;
            this.lastError = null;
            if (!settled) {
              settled = true;
              resolve(true);
            }
            continue;
          }

          if (line.startsWith('__RES__\t')) {
            const firstTab = line.indexOf('\t', 8);
            if (firstTab !== -1) {
              const id = line.slice(8, firstTab);
              const jsonStr = line.slice(firstTab + 1);
              const entry = this.pending.get(id);
              if (entry) {
                clearTimeout(entry.timer);
                this.pending.delete(id);
                try {
                  const parsed = JSON.parse(jsonStr);
                  parsed.latencyMs = Date.now() - entry.sentAt;
                  entry.resolve(parsed);
                } catch (parseErr) {
                  entry.resolve({ ok: false, error: `Parse error: ${parseErr.message}`, raw: jsonStr.slice(0, 200) });
                }
              }
            }
            continue;
          }

          if (line.startsWith('__EVT__\t')) {
            const jsonStr = line.slice(8);
            try {
              const evt = JSON.parse(jsonStr);
              this.emit('native-event', evt);
              if (evt.type === 'killswitch') this.emit('killswitch', evt);
              else if (evt.type === 'user_input') this.emit('user-input', evt);
            } catch (_) {}
          }
        }
      });

      child.stderr.on('data', (d) => {
        stderrAcc += d.toString('utf8');
        if (stderrAcc.length > 2000) stderrAcc = stderrAcc.slice(-2000);
      });

      child.on('error', (err) => {
        clearTimeout(bootTimer);
        fail(err);
      });

      child.on('exit', (code) => {
        clearTimeout(bootTimer);
        this.ready = false;
        this.hooksActive = false;
        this.proc = null;
        this.bootPromise = null;
        this._cleanupTempFile();
        for (const [id, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: `NativeHost berhenti (exit ${code}).` });
          this.pending.delete(id);
        }
        if (!settled) {
          fail(new Error(`NativeHost keluar saat boot (exit ${code}): ${stderrAcc.trim()}`));
        }
      });
    });

    return this.bootPromise;
  }

  async call(cmd, args = [], timeoutMs = 8000) {
    await this.ensureStarted();
    if (!this.proc || !this.proc.stdin.writable) {
      return { ok: false, error: 'NativeHost stdin tidak tersedia.' };
    }

    const id = String(++this.seq);
    const payload = [id, cmd, ...args.map(b64Arg)].join('\t') + '\n';

    return new Promise((resolve) => {
      const sentAt = Date.now();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: `Timeout NativeHost cmd "${cmd}" (>${timeoutMs}ms).` });
      }, timeoutMs);

      this.pending.set(id, { resolve, timer, sentAt });
      try {
        this.proc.stdin.write(payload, 'utf8');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: err.message });
      }
    });
  }

  async ping() {
    return this.call('ping', [], 3000);
  }

  async listDisplays() {
    return this.call('displays', [], 4000);
  }

  async getForeground() {
    return this.call('foreground', [], 4000);
  }

  async listWindows() {
    return this.call('list_windows', [], 4000);
  }

  async windowControl(op, opts = {}) {
    const procs = Array.isArray(opts.processNames) ? opts.processNames.join(',') : (opts.processNames || '');
    const keys = Array.isArray(opts.titleKeywords) ? opts.titleKeywords.join(',') : (opts.titleKeywords || '');
    const hwnd = opts.hwnd ? String(opts.hwnd) : '0';
    return this.call('window_control', [op, procs, keys, hwnd], 6000);
  }

  async clickAt(x, y, button = 'left', count = 1) {
    return this.call('click_at', [Math.round(x), Math.round(y), button, count], 5000);
  }

  async scroll(deltaY, x = null, y = null) {
    const args = x !== null && y !== null ? [Math.round(deltaY), Math.round(x), Math.round(y)] : [Math.round(deltaY), '', ''];
    return this.call('scroll', args, 4000);
  }

  async typeText(text, gapMs = 15) {
    return this.call('type_text', [String(text || ''), gapMs], Math.max(5000, String(text || '').length * (gapMs + 10) + 3000));
  }

  async pressCombo(combo) {
    return this.call('press_combo', [String(combo || '')], 4000);
  }

  async releaseAll() {
    if (!this.ready) return { ok: true };
    return this.call('release_all', [], 3000);
  }

  async startHooks() {
    const res = await this.call('start_hooks', [], 5000);
    this.hooksActive = Boolean(res && res.ok);
    return res;
  }

  async stopHooks() {
    if (!this.ready) return { ok: true };
    const res = await this.call('stop_hooks', [], 3000);
    this.hooksActive = false;
    return res;
  }

  async snapshotUia(opts = {}) {
    return this.call(
      'snapshot_uia',
      [
        opts.app || '',
        opts.hwnd ? String(opts.hwnd) : '0',
        opts.interactiveOnly === false ? '0' : '1',
        opts.maxElements || 80
      ],
      9000
    );
  }

  async actUia(hwnd, runtimeId, op = 'invoke', value = '', mode = 'headless') {
    return this.call('act_uia', [String(hwnd || 0), runtimeId || '', op, value || '', mode], 8000);
  }

  async captureScreen(opts = {}) {
    return this.call(
      'capture_screen',
      [
        opts.maskPasswords === false ? '0' : '1',
        opts.maxEdge || 1280,
        opts.quality || 70
      ],
      9000
    );
  }

  async scanOcr() {
    return this.call('ocr_scan', [], 8000);
  }

  async getSpeakerPeak() {
    return this.call('speaker_peak', [], 2000);
  }

  launchExternal(target, fallback = null) {
    return new Promise((resolve) => {
      try {
        if (!target) return resolve({ ok: false, error: 'Target aplikasi kosong.' });
        if (target.startsWith('shell:AppsFolder\\')) {
          const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' });
          child.unref();
          return resolve({ ok: true, launched: target });
        }
        const child = spawn('cmd.exe', ['/c', 'start', '', target], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        });
        child.on('error', () => {
          if (fallback) {
            const fb = spawn('cmd.exe', ['/c', 'start', '', fallback], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true
            });
            fb.unref();
            resolve({ ok: true, launched: fallback, usedFallback: true });
          } else {
            resolve({ ok: false, error: `Gagal membuka ${target}` });
          }
        });
        child.unref();
        resolve({ ok: true, launched: target });
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });
  }

  getStatus() {
    return {
      ready: this.ready,
      bootMs: this.lastBootMs,
      hooksActive: this.hooksActive,
      pendingCalls: this.pending.size,
      lastError: this.lastError
    };
  }

  async shutdown() {
    if (!this.proc) {
      this._cleanupTempFile();
      return;
    }
    try {
      await this.call('quit', [], 1500);
    } catch (_) {}
    try {
      this.proc.kill();
    } catch (_) {}
    this.proc = null;
    this.ready = false;
    this.hooksActive = false;
    this._cleanupTempFile();
  }
}

module.exports = { NativeHost, CSHARP_SOURCE };
