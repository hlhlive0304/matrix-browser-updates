import { execFile } from 'child_process'
import { existsSync, readdirSync, statSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

const MY_DRIVE_NAMES = ['My Drive', '我的云端硬盘', '我的雲端硬碟']
const MEDIA_IMAGE_EXT = /\.(jpe?g|png|webp)$/i

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Prefer the "My Drive" sub folder when a Drive-for-Desktop root is given */
function withMyDrive(root: string): string {
  for (const name of MY_DRIVE_NAMES) {
    const p = join(root, name)
    if (isDir(p)) return p
  }
  return root
}

function listVolumesLabeledGoogleDrive(): Promise<string[]> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([])
    execFile(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_LogicalDisk | Where-Object { $_.VolumeName -match 'Google Drive' } | ForEach-Object { $_.DeviceID }"
      ],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve([])
        resolve(
          String(stdout)
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => /^[A-Za-z]:$/.test(s))
            .map((s) => `${s}\\`)
        )
      }
    )
  })
}

/**
 * Detect Google Drive for Desktop folders:
 *  - "Stream files" mode mounts a virtual drive (e.g. G:\) labelled "Google Drive"
 *  - "Mirror files" mode keeps a normal folder in the user's profile
 */
export async function detectCloudDriveDirs(): Promise<string[]> {
  const found: string[] = []
  for (const root of await listVolumesLabeledGoogleDrive()) {
    if (isDir(root)) found.push(withMyDrive(root))
  }
  const home = homedir()
  for (const name of [...MY_DRIVE_NAMES, 'Google Drive', 'GoogleDrive']) {
    const p = join(home, name)
    if (isDir(p)) found.push(withMyDrive(p))
  }
  return Array.from(new Set(found))
}

/** The folder the file pickers should open in: user's choice first, otherwise auto-detected */
export async function resolveCloudDir(configured: string): Promise<string> {
  if (configured && existsSync(configured)) return configured
  const detected = await detectCloudDriveDirs()
  return detected[0] || ''
}

/** Non-recursive list of image files directly inside a folder */
export function listImagesInFolder(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((f) => MEDIA_IMAGE_EXT.test(f))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((f) => join(dir, f))
      .filter((p) => {
        try {
          return statSync(p).isFile()
        } catch {
          return false
        }
      })
  } catch {
    return []
  }
}
