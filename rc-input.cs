// Удалённое управление: нажимает клавиши и двигает мышь по командам из stdin.
// Отдельно ловит физический Esc (не присланный по сети) — трижды подряд прерывает управление.
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class ZvIn {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [StructLayout(LayoutKind.Sequential)] struct KBDLL { public uint vk; public uint scan; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc fn, IntPtr mod, uint tid);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string n);

  static readonly int SZ = Marshal.SizeOf(typeof(INPUT));
  static HookProc keep;
  static readonly object outLock = new object();
  static void Out(string s) { lock (outLock) { Console.Out.WriteLine(s); Console.Out.Flush(); } }

  static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, SZ); }
  static INPUT Mouse(int dx, int dy, uint data, uint flags) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags; return i; }
  static INPUT Key(ushort vk, ushort scan, uint flags) { INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i; }

  // x, y — доля 0..1 внутри экрана L,T,W,H (физические пиксели)
  static void MoveAbs(double x, double y, int L, int T, int W, int H) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    double px = L + Math.Max(0, Math.Min(1, x)) * (W - 1), py = T + Math.Max(0, Math.Min(1, y)) * (H - 1);
    int dx = (int)Math.Round((px - vx) * 65535.0 / Math.Max(1, vw - 1)), dy = (int)Math.Round((py - vy) * 65535.0 / Math.Max(1, vh - 1));
    Send(Mouse(dx, dy, 0, 0x0001 | 0x8000 | 0x4000));
  }
  static void Button(int b, bool down) {
    uint f = b == 2 ? (down ? 0x0008u : 0x0010u) : b == 1 ? (down ? 0x0020u : 0x0040u) : (down ? 0x0002u : 0x0004u);
    Send(Mouse(0, 0, 0, f));
  }

  static IntPtr Hook(int code, IntPtr w, IntPtr l) {
    if (code >= 0 && ((int)w == 0x0100 || (int)w == 0x0104)) {
      KBDLL k = (KBDLL)Marshal.PtrToStructure(l, typeof(KBDLL));
      if (k.vk == 0x1B && (k.flags & 0x10) == 0) Out("ESC"); // 0x10 — нажатие пришло программно, его не считаем
    }
    return CallNextHookEx(IntPtr.Zero, code, w, l);
  }

  public static void Run() {
    Thread t = new Thread(() => {
      keep = Hook;
      SetWindowsHookEx(13, keep, GetModuleHandle(null), 0);
      MSG m; while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
    });
    t.IsBackground = true; t.Start();
    Out("READY");
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      try {
        string[] a = line.Split(' ');
        switch (a[0]) {
          case "M": MoveAbs(double.Parse(a[1], System.Globalization.CultureInfo.InvariantCulture), double.Parse(a[2], System.Globalization.CultureInfo.InvariantCulture), int.Parse(a[3]), int.Parse(a[4]), int.Parse(a[5]), int.Parse(a[6])); break;
          case "R": Send(Mouse(int.Parse(a[1]), int.Parse(a[2]), 0, 0x0001)); break;
          case "B": Button(int.Parse(a[1]), a[2] == "1"); break;
          case "W": Send(Mouse(0, 0, (uint)int.Parse(a[1]), a[2] == "1" ? 0x1000u : 0x0800u)); break;
          case "K": { ushort sc = ushort.Parse(a[1]); bool ext = a[2] == "1", down = a[3] == "1"; Send(Key(0, sc, 0x0008u | (ext ? 0x0001u : 0) | (down ? 0 : 0x0002u))); break; }
          case "V": { ushort vk = ushort.Parse(a[1]); bool down = a[2] == "1"; Send(Key(vk, 0, down ? 0 : 0x0002u)); break; }
          case "U": {
            string s = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(a[1]));
            foreach (char c in s) { Send(Key(0, c, 0x0004)); Send(Key(0, c, 0x0004 | 0x0002)); }
            break;
          }
        }
      } catch (Exception) { }
    }
  }
}
