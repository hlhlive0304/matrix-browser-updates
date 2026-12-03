import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/**
 * Tile all visible top-level Chromium/Chrome windows belonging to MatrixBrowser's profile directories
 * neatly into a responsive grid across the primary monitor's working area.
 */
export async function tileProfileBrowserWindows(profilesRootDir: string): Promise<number> {
  if (process.platform !== 'win32') {
    return 0
  }

  const escapedProfilesDir = profilesRootDir.replace(/'/g, "''")

  const psScript = `
$ErrorActionPreference = 'Stop'
$profilesRoot = '${escapedProfilesDir}'

$procs = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine.IndexOf($profilesRoot, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
}

if (-not $procs) {
  Write-Output "TILED:0"
  exit 0
}

$pidSet = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($p in $procs) {
  [void]$pidSet.Add([int]$p.ProcessId)
}

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class MatrixWinTiler {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("user32.dll")]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref RECT pvParam, uint fWinIni);

  public static int TileForPids(HashSet<int> targetPids) {
    List<IntPtr> windows = new List<IntPtr>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (!targetPids.Contains((int)pid)) return true;

      StringBuilder cls = new StringBuilder(128);
      GetClassName(hWnd, cls, cls.Capacity);
      if (!cls.ToString().StartsWith("Chrome_WidgetWin_")) return true;

      StringBuilder title = new StringBuilder(256);
      GetWindowText(hWnd, title, title.Capacity);
      if (string.IsNullOrWhiteSpace(title.ToString())) return true;

      windows.Add(hWnd);
      return true;
    }, IntPtr.Zero);

    int count = windows.Count;
    if (count == 0) return 0;

    RECT work = new RECT();
    SystemParametersInfo(0x0030, 0, ref work, 0); // SPI_GETWORKAREA
    int workW = Math.Max(800, work.Right - work.Left);
    int workH = Math.Max(600, work.Bottom - work.Top);

    int cols = count == 1 ? 1 : (int)Math.Ceiling(Math.Sqrt(count));
    int rows = (int)Math.Ceiling((double)count / cols);

    int cellW = workW / cols;
    int cellH = workH / rows;

    for (int i = 0; i < count; i++) {
      int r = i / cols;
      int c = i % cols;
      int x = work.Left + c * cellW;
      int y = work.Top + r * cellH;
      IntPtr h = windows[i];
      ShowWindow(h, 9); // SW_RESTORE
      MoveWindow(h, x, y, cellW, cellH, true);
      SetForegroundWindow(h);
    }
    return count;
  }
}
"@

$tiled = [MatrixWinTiler]::TileForPids($pidSet)
Write-Output "TILED:$tiled"
`

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    { timeout: 15000 }
  )

  const match = stdout.match(/TILED:(\d+)/)
  return match ? Number(match[1]) : 0
}
