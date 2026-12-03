import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

const root = process.cwd()
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const baseUrl =
  process.env.OTA_BASE_URL ||
  'https://github.com/hlhlive0304/matrix-browser-updates/releases/latest/download'

const releaseDir = join(root, 'release-ota')
mkdirSync(releaseDir, { recursive: true })

const bundleName = `app-bundle-${version}.zip`
const bundlePath = join(releaseDir, bundleName)

const itemsToPack = ['out', 'package.json']
if (existsSync(join(root, 'resources'))) {
  itemsToPack.push('resources')
}

execFileSync('tar.exe', ['-a', '-cf', bundlePath, ...itemsToPack], { cwd: root, stdio: 'inherit' })

const sha256 = createHash('sha256').update(readFileSync(bundlePath)).digest('hex')
const manifest = {
  version,
  releaseDate: new Date().toISOString(),
  notes: process.env.OTA_NOTES || `MatrixBrowser Studio v${version} 在线热更新包`,
  bundleZipUrl: `${baseUrl.replace(/\/$/, '')}/${bundleName}`,
  sha256
}

writeFileSync(join(releaseDir, 'latest.json'), JSON.stringify(manifest, null, 2), 'utf8')
console.log(`OTA package built successfully:\n- ${bundlePath}\n- ${join(releaseDir, 'latest.json')}\n- SHA256: ${sha256}`)
