import type { FingerprintConfig } from '@shared/types'

export interface BuildLaunchArgsOptions {
  fingerprint: FingerprintConfig
  isFingerprintChromium: boolean
  localProxyPort?: number
  userDataDir?: string
}

/**
 * Build launch flags tailored for `adryfish/fingerprint-chromium` (C++ anti-fingerprint kernel)
 * with graceful fallback flags for system Chrome.
 */
export function buildBrowserLaunchArgs(opts: BuildLaunchArgsOptions): string[] {
  const { fingerprint: fp, isFingerprintChromium, localProxyPort, userDataDir } = opts

  const args: string[] = [
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-infobars',
    '--password-store=basic'
  ]

  if (userDataDir) {
    args.push(`--user-data-dir=${userDataDir}`)
  }

  // C++ level deterministic hardware persona flags (supported by fingerprint-chromium)
  if (isFingerprintChromium) {
    args.push(`--fingerprint=${fp.seed}`)
    args.push(`--fingerprint-platform=${fp.osPlatform}`)
    if (fp.osVersion) {
      args.push(`--fingerprint-platform-version=${fp.osVersion}`)
    }
    if (fp.brand) {
      args.push(`--fingerprint-brand=${fp.brand}`)
    }
    if (fp.brandVersion) {
      args.push(`--fingerprint-brand-version=${fp.brandVersion}`)
    }
    if (fp.gpuVendor) {
      args.push(`--fingerprint-gpu-vendor=${fp.gpuVendor}`)
    }
    if (fp.gpuRenderer) {
      args.push(`--fingerprint-gpu-renderer=${fp.gpuRenderer}`)
    }
    if (fp.timezone) {
      args.push(`--timezone=${fp.timezone}`)
    }
    if (fp.acceptLanguage) {
      args.push(`--accept-lang=${fp.acceptLanguage}`)
    }
  }

  // Browser UI language: allow one-click Chinese UI override while keeping Accept-Language aligned to IP
  if (fp.uiLanguageMode === 'zh') {
    args.push('--lang=zh-CN')
  } else if (fp.language) {
    args.push(`--lang=${fp.language}`)
  }

  // WebRTC strict anti-leak protection (prevents STUN from leaking real LAN/WAN IP)
  if (fp.webrtcPolicy === 'disabled') {
    args.push('--disable-non-proxied-udp')
    args.push('--force-webrtc-ip-handling-policy=disable_non_proxied_udp')
    args.push('--enforce-webrtc-ip-permission-check')
  } else {
    args.push('--disable-non-proxied-udp')
    args.push('--force-webrtc-ip-handling-policy=default_public_interface_only')
  }

  // Route ALL traffic & DNS exclusively through the local authenticated proxy bridge
  if (localProxyPort) {
    args.push(`--proxy-server=http://127.0.0.1:${localProxyPort}`)
    args.push('--proxy-bypass-list=<-loopback>')
  }

  return args
}
