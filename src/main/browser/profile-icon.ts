import { execFile } from 'child_process'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

// Crisp 5x7 bitmap glyphs for '0'-'9' and '#'
const GLYPHS_5X7: Record<string, string[]> = {
  '#': [
    '01010',
    '11111',
    '01010',
    '01010',
    '11111',
    '01010',
    '00000'
  ],
  '0': [
    '01110',
    '10001',
    '10011',
    '10101',
    '11001',
    '10001',
    '01110'
  ],
  '1': [
    '00100',
    '01100',
    '00100',
    '00100',
    '00100',
    '00100',
    '01110'
  ],
  '2': [
    '01110',
    '10001',
    '00001',
    '00110',
    '01000',
    '10000',
    '11111'
  ],
  '3': [
    '11110',
    '00001',
    '00001',
    '01110',
    '00001',
    '00001',
    '11110'
  ],
  '4': [
    '00010',
    '00110',
    '01010',
    '10010',
    '11111',
    '00010',
    '00010'
  ],
  '5': [
    '11111',
    '10000',
    '11110',
    '00001',
    '00001',
    '10001',
    '01110'
  ],
  '6': [
    '01110',
    '10000',
    '11110',
    '10001',
    '10001',
    '10001',
    '01110'
  ],
  '7': [
    '11111',
    '00001',
    '00010',
    '00100',
    '01000',
    '01000',
    '01000'
  ],
  '8': [
    '01110',
    '10001',
    '10001',
    '01110',
    '10001',
    '10001',
    '01110'
  ],
  '9': [
    '01110',
    '10001',
    '10001',
    '01111',
    '00001',
    '00001',
    '01110'
  ]
}

function insideRoundedBox(x: number, y: number, pad: number, size: number, radius: number): boolean {
  const x0 = pad
  const y0 = pad
  const x1 = size - pad - 1
  const y1 = size - pad - 1
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.max(x0 + radius, Math.min(x, x1 - radius))
  const cy = Math.max(y0 + radius, Math.min(y, y1 - radius))
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= radius * radius
}

/**
 * Render a single BMP DIB frame (bottom-up BGRA + 1-bit AND mask) for universal Win32 .ico compatibility.
 */
function renderBmpIconFrame(size: number, label: string): Buffer {
  const xorSize = size * size * 4
  const maskRowBytes = Math.ceil(size / 32) * 4
  const andSize = maskRowBytes * size
  const headerSize = 40
  const buf = Buffer.alloc(headerSize + xorSize + andSize, 0)

  // BITMAPINFOHEADER (height is doubled for XOR + AND masks in ICO format)
  buf.writeUInt32LE(headerSize, 0)
  buf.writeInt32LE(size, 4)
  buf.writeInt32LE(size * 2, 8)
  buf.writeUInt16LE(1, 12) // Planes
  buf.writeUInt16LE(32, 14) // 32-bit BGRA
  buf.writeUInt32LE(0, 16) // BI_RGB
  buf.writeUInt32LE(xorSize + andSize, 20)

  const chars = label.slice(0, 3).split('')
  const glyphW = 5
  const glyphH = 7
  const spacing = 1
  const totalUnitsW = chars.length * glyphW + (chars.length - 1) * spacing

  const scale = Math.max(1, Math.floor((size * 0.62) / Math.max(totalUnitsW, glyphH)))
  const textPixelW = totalUnitsW * scale
  const textPixelH = glyphH * scale
  const startX = Math.floor((size - textPixelW) / 2)
  const startY = Math.floor((size - textPixelH) / 2)

  const pad = Math.max(1, Math.round(size * 0.05))
  const radius = Math.max(3, Math.round(size * 0.24))

  const isTextPixel = (x: number, y: number): boolean => {
    if (x < startX || x >= startX + textPixelW || y < startY || y >= startY + textPixelH) {
      return false
    }
    const ux = Math.floor((x - startX) / scale)
    const uy = Math.floor((y - startY) / scale)
    const charSlotW = glyphW + spacing
    const charIdx = Math.floor(ux / charSlotW)
    const inCharX = ux % charSlotW
    if (inCharX >= glyphW || charIdx >= chars.length) return false
    const glyph = GLYPHS_5X7[chars[charIdx]]
    if (!glyph) return false
    return glyph[uy]?.[inCharX] === '1'
  }

  for (let y = 0; y < size; y++) {
    // BMP DIB stores rows bottom-up
    const bmpRow = size - 1 - y
    for (let x = 0; x < size; x++) {
      const pixelOffset = headerSize + (bmpRow * size + x) * 4

      if (!insideRoundedBox(x, y, pad, size, radius)) {
        // Transparent pixel + set bit in AND mask
        const maskByteIndex = headerSize + xorSize + bmpRow * maskRowBytes + (x >> 3)
        buf[maskByteIndex] |= 0x80 >> (x & 7)
        continue
      }

      // Vivid Emerald-Teal gradient (#059669 -> #0d9488 -> #0284c7), completely distinct from Chrome & Purple M
      const t = (x + y) / (size * 2)
      let r = Math.round(16 + (6 - 16) * t)
      let g = Math.round(185 + (148 - 185) * t)
      let b = Math.round(129 + (162 - 129) * t)

      // Subtle inner top highlight border
      if (y <= pad + 1 || x <= pad + 1) {
        r = Math.min(255, r + 40)
        g = Math.min(255, g + 35)
        b = Math.min(255, b + 35)
      }

      if (isTextPixel(x, y)) {
        r = 255
        g = 255
        b = 255
      } else if (size >= 32 && isTextPixel(x, y - 1)) {
        // Subtle drop shadow under white digits for crisp readability
        r = Math.round(r * 0.55)
        g = Math.round(g * 0.55)
        b = Math.round(b * 0.55)
      }

      buf[pixelOffset] = b
      buf[pixelOffset + 1] = g
      buf[pixelOffset + 2] = r
      buf[pixelOffset + 3] = 255
    }
  }

  return buf
}

/**
 * Generate a multi-resolution (48x48, 32x32, 16x16) Windows .ico badge for a profile (e.g. "1", "2", "15").
 */
export function ensureProfileBadgeIcon(userDataDir: string, serialNumber: number): string {
  mkdirSync(userDataDir, { recursive: true })
  const label = serialNumber < 10 ? `#${serialNumber}` : String(serialNumber)
  const iconPath = join(userDataDir, `matrix-env-${serialNumber}.ico`)

  if (!existsSync(iconPath)) {
    const sizes = [48, 32, 16]
    const frames = sizes.map((s) => renderBmpIconFrame(s, label))

    const header = Buffer.alloc(6 + sizes.length * 16)
    header.writeUInt16LE(0, 0)
    header.writeUInt16LE(1, 2) // ICO
    header.writeUInt16LE(sizes.length, 4)

    let dataOffset = header.length
    for (let i = 0; i < sizes.length; i++) {
      const entryOffset = 6 + i * 16
      header[entryOffset] = sizes[i]
      header[entryOffset + 1] = sizes[i]
      header[entryOffset + 2] = 0
      header[entryOffset + 3] = 0
      header.writeUInt16LE(1, entryOffset + 4)
      header.writeUInt16LE(32, entryOffset + 6)
      header.writeUInt32LE(frames[i].length, entryOffset + 8)
      header.writeUInt32LE(dataOffset, entryOffset + 12)
      dataOffset += frames[i].length
    }

    const icoBuffer = Buffer.concat([header, ...frames])
    writeFileSync(iconPath, icoBuffer)

    // Also place inside Default/Google Profile.ico so Chrome's internal profile avatar matches
    const defaultDir = join(userDataDir, 'Default')
    mkdirSync(defaultDir, { recursive: true })
    try {
      writeFileSync(join(defaultDir, 'Google Profile.ico'), icoBuffer)
    } catch {
      // ignore if locked
    }
  }

  return iconPath
}

/**
 * Detach an environment browser window from the system Chrome taskbar group
 * and assign its dedicated Emerald-Teal numbered icon on both the Windows Taskbar & Window Titlebar.
 */
export async function applyCustomIconToProfileWindow(opts: {
  userDataDir: string
  serialNumber: number
  profileName: string
  iconPath: string
}): Promise<boolean> {
  if (process.platform !== 'win32') return false

  const escapedDir = opts.userDataDir.replace(/'/g, "''")
  const escapedIcon = opts.iconPath.replace(/'/g, "''")
  const escapedAppId = `MatrixBrowser.Env.${opts.serialNumber}`.replace(/'/g, "''")
  const escapedDisplay = `#${opts.serialNumber} ${opts.profileName}`.replace(/'/g, "''")

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$targetDir = '${escapedDir}'
$iconPath = '${escapedIcon}'
$appId = '${escapedAppId}'
$displayName = '${escapedDisplay}'

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class MatrixTaskbarIconSetter {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  public struct PROPERTYKEY {
    public Guid fmtid;
    public uint pid;
    public PROPERTYKEY(Guid guid, uint id) { fmtid = guid; pid = id; }
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct PROPVARIANT {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr pszVal;
    public static PROPVARIANT FromString(string val) {
      PROPVARIANT pv = new PROPVARIANT();
      pv.vt = 31;
      pv.pszVal = Marshal.StringToCoTaskMemUni(val);
      return pv;
    }
  }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPropertyStore {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out PROPERTYKEY pkey);
    int GetValue([In] ref PROPERTYKEY key, out PROPVARIANT pv);
    int SetValue([In] ref PROPERTYKEY key, [In] ref PROPVARIANT pv);
    int Commit();
  }

  [DllImport("shell32.dll")]
  public static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore ppv);

  [DllImport("ole32.dll")]
  public static extern int PropVariantClear(ref PROPVARIANT pvar);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr LoadImage(IntPtr hInst, string lpszName, uint uType, int cxDesired, int cyDesired, uint fuLoad);

  [DllImport("user32.dll")]
  public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll", EntryPoint = "SetClassLongPtrW")]
  public static extern IntPtr SetClassLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

  public static int ApplyToPids(HashSet<int> pids, string appId, string iconFile, string titleLabel) {
    IntPtr hIconBig = LoadImage(IntPtr.Zero, iconFile, 1, 48, 48, 0x0010);
    IntPtr hIconSmall = LoadImage(IntPtr.Zero, iconFile, 1, 16, 16, 0x0010);
    int count = 0;

    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (!pids.Contains((int)pid)) return true;

      StringBuilder cls = new StringBuilder(128);
      GetClassName(hWnd, cls, cls.Capacity);
      if (!cls.ToString().StartsWith("Chrome_WidgetWin_")) return true;

      StringBuilder title = new StringBuilder(256);
      GetWindowText(hWnd, title, title.Capacity);
      if (string.IsNullOrWhiteSpace(title.ToString())) return true;

      Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
      IPropertyStore store;
      if (SHGetPropertyStoreForWindow(hWnd, ref iid, out store) == 0 && store != null) {
        Guid g = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
        PROPERTYKEY pkIcon = new PROPERTYKEY(g, 3);
        PROPERTYKEY pkName = new PROPERTYKEY(g, 4);
        PROPERTYKEY pkId = new PROPERTYKEY(g, 5);

        PROPVARIANT vIcon = PROPVARIANT.FromString(iconFile + ",0");
        PROPVARIANT vName = PROPVARIANT.FromString(titleLabel);
        PROPVARIANT vId = PROPVARIANT.FromString(appId);

        store.SetValue(ref pkIcon, ref vIcon);
        store.SetValue(ref pkName, ref vName);
        store.SetValue(ref pkId, ref vId);
        store.Commit();

        PropVariantClear(ref vIcon);
        PropVariantClear(ref vName);
        PropVariantClear(ref vId);
      }

      if (hIconBig != IntPtr.Zero) {
        SendMessage(hWnd, 0x0080, (IntPtr)1, hIconBig);
        SetClassLongPtr64(hWnd, -14, hIconBig);
      }
      if (hIconSmall != IntPtr.Zero) {
        SendMessage(hWnd, 0x0080, (IntPtr)0, hIconSmall);
        SetClassLongPtr64(hWnd, -34, hIconSmall);
      }
      count++;
      return true;
    }, IntPtr.Zero);

    return count;
  }
}
"@

# Poll up to 8 times (~5s total) to catch newly spawned browser window as soon as it becomes visible
for ($attempt = 0; $attempt -lt 8; $attempt++) {
  $procs = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.IndexOf($targetDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
  }
  if ($procs) {
    $set = New-Object 'System.Collections.Generic.HashSet[int]'
    foreach ($p in $procs) { [void]$set.Add([int]$p.ProcessId) }
    $applied = [MatrixTaskbarIconSetter]::ApplyToPids($set, $appId, $iconPath, $displayName)
    if ($applied -gt 0) {
      Write-Output "ICON_APPLIED:$applied"
      exit 0
    }
  }
  Start-Sleep -Milliseconds 650
}
Write-Output "ICON_APPLIED:0"
`

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { timeout: 15000 }
    )
    return /ICON_APPLIED:[1-9]/.test(stdout)
  } catch {
    return false
  }
}
