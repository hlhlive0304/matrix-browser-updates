import http from 'http'
import https from 'https'
import net from 'net'
import tls from 'tls'
import { URL } from 'url'
import type { InlineProxy, ProxyCheckResult } from '@shared/types'

/**
 * Country code -> standard browser locale & Accept-Language mapping
 * Used to automatically align browser fingerprint locale with proxy exit IP
 */
const COUNTRY_LOCALE_MAP: Record<string, { lang: string; acceptLang: string }> = {
  US: { lang: 'en-US', acceptLang: 'en-US,en;q=0.9' },
  GB: { lang: 'en-GB', acceptLang: 'en-GB,en-US;q=0.9,en;q=0.8' },
  CA: { lang: 'en-CA', acceptLang: 'en-CA,en-US;q=0.9,en;q=0.8' },
  AU: { lang: 'en-AU', acceptLang: 'en-AU,en-US;q=0.9,en;q=0.8' },
  NZ: { lang: 'en-NZ', acceptLang: 'en-NZ,en;q=0.9' },
  SG: { lang: 'en-SG', acceptLang: 'en-SG,en;q=0.9,zh-SG;q=0.8' },
  PH: { lang: 'en-PH', acceptLang: 'en-PH,en-US;q=0.9,en;q=0.8' },
  IN: { lang: 'en-IN', acceptLang: 'en-IN,en-GB;q=0.9,en;q=0.8' },
  MY: { lang: 'ms-MY', acceptLang: 'en-MY,en;q=0.9,ms-MY;q=0.8' },
  JP: { lang: 'ja-JP', acceptLang: 'ja-JP,ja;q=0.9,en-US;q=0.8,en;q=0.7' },
  KR: { lang: 'ko-KR', acceptLang: 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7' },
  TW: { lang: 'zh-TW', acceptLang: 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7' },
  HK: { lang: 'zh-HK', acceptLang: 'zh-HK,zh-TW;q=0.9,en-US;q=0.8,en;q=0.7' },
  TH: { lang: 'th-TH', acceptLang: 'th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7' },
  VN: { lang: 'vi-VN', acceptLang: 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7' },
  ID: { lang: 'id-ID', acceptLang: 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7' },
  DE: { lang: 'de-DE', acceptLang: 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7' },
  FR: { lang: 'fr-FR', acceptLang: 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7' },
  ES: { lang: 'es-ES', acceptLang: 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7' },
  MX: { lang: 'es-MX', acceptLang: 'es-MX,es;q=0.9,en-US;q=0.8,en;q=0.7' },
  AR: { lang: 'es-AR', acceptLang: 'es-AR,es;q=0.9,en;q=0.8' },
  CO: { lang: 'es-CO', acceptLang: 'es-CO,es;q=0.9,en;q=0.8' },
  BR: { lang: 'pt-BR', acceptLang: 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7' },
  PT: { lang: 'pt-PT', acceptLang: 'pt-PT,pt;q=0.9,en;q=0.8' },
  IT: { lang: 'it-IT', acceptLang: 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7' },
  NL: { lang: 'nl-NL', acceptLang: 'nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7' },
  PL: { lang: 'pl-PL', acceptLang: 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7' },
  RU: { lang: 'ru-RU', acceptLang: 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7' },
  TR: { lang: 'tr-TR', acceptLang: 'tr-TR,tr;q=0.9,en-US;q=0.8' },
  AE: { lang: 'ar-AE', acceptLang: 'en-AE,en;q=0.9,ar-AE;q=0.8' }
}

export function deriveLocaleFromCountry(countryCode?: string): { lang: string; acceptLang: string } {
  if (!countryCode) return { lang: 'en-US', acceptLang: 'en-US,en;q=0.9' }
  const upper = countryCode.toUpperCase()
  return COUNTRY_LOCALE_MAP[upper] || { lang: 'en-US', acceptLang: 'en-US,en;q=0.9' }
}

/**
 * Establish a raw TCP tunnel through an upstream SOCKS5 proxy (RFC 1928 + RFC 1929).
 * Uses ATYP=0x03 (Domain Name) so DNS resolution happens remotely on the proxy server (zero local DNS leak).
 */
function connectSocks5Tunnel(
  upstream: InlineProxy,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: upstream.host, port: upstream.port })
    let settled = false

    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(err)
    }

    socket.setTimeout(timeoutMs, () => fail(new Error('SOCKS5 代理连接超时')))
    socket.once('error', fail)

    const readBytes = (minLen: number): Promise<Buffer> =>
      new Promise((res, rej) => {
        const onData = (): void => {
          if (socket.readableLength >= minLen) {
            cleanup()
            const chunk = socket.read(minLen) as Buffer
            res(chunk)
          }
        }
        const onClose = (): void => {
          cleanup()
          rej(new Error('SOCKS5 握手期间连接意外断开'))
        }
        const cleanup = (): void => {
          socket.off('readable', onData)
          socket.off('close', onClose)
        }
        socket.on('readable', onData)
        socket.once('close', onClose)
        onData()
      })

    socket.once('connect', async () => {
      try {
        const hasAuth = Boolean(upstream.username || upstream.password)
        // Step 1: Method Greeting
        socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]))
        const methodReply = await readBytes(2)
        if (methodReply[0] !== 0x05) {
          throw new Error('无效的 SOCKS5 协议响应')
        }

        // Step 2: Username/Password Auth (RFC 1929)
        if (methodReply[1] === 0x02) {
          const uBuf = Buffer.from(upstream.username || '', 'utf8')
          const pBuf = Buffer.from(upstream.password || '', 'utf8')
          const authPacket = Buffer.concat([
            Buffer.from([0x01, uBuf.length]),
            uBuf,
            Buffer.from([pBuf.length]),
            pBuf
          ])
          socket.write(authPacket)
          const authReply = await readBytes(2)
          if (authReply[1] !== 0x00) {
            throw new Error('SOCKS5 代理账号或密码认证失败')
          }
        } else if (methodReply[1] !== 0x00) {
          throw new Error('SOCKS5 代理服务器拒绝了认证方式')
        }

        // Step 3: CONNECT Request (remote DNS via ATYP=0x03 unless IPv4 literal)
        const portBuf = Buffer.alloc(2)
        portBuf.writeUInt16BE(targetPort, 0)

        let addrPayload: Buffer
        if (net.isIPv4(targetHost)) {
          const octets = targetHost.split('.').map((n) => Number(n))
          addrPayload = Buffer.from([0x01, ...octets])
        } else {
          const hostBuf = Buffer.from(targetHost, 'utf8')
          addrPayload = Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf])
        }

        socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrPayload, portBuf]))

        const respHead = await readBytes(4)
        if (respHead[1] !== 0x00) {
          throw new Error(`SOCKS5 目标连接失败 (状态码: 0x${respHead[1].toString(16)})`)
        }

        // Consume BND.ADDR + BND.PORT
        const atyp = respHead[3]
        if (atyp === 0x01) {
          await readBytes(4 + 2)
        } else if (atyp === 0x03) {
          const lenBuf = await readBytes(1)
          await readBytes(lenBuf[0] + 2)
        } else if (atyp === 0x04) {
          await readBytes(16 + 2)
        }

        socket.setTimeout(0)
        settled = true
        resolve(socket)
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)))
      }
    })
  })
}

/**
 * Establish a raw TCP tunnel through an upstream HTTP/HTTPS proxy via HTTP CONNECT.
 * Preserves end-to-end TLS handshake (Chrome's native BoringSSL JA3/JA4 fingerprint stays 100% intact).
 */
function connectHttpProxyTunnel(
  upstream: InlineProxy,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket: net.Socket =
      upstream.protocol === 'https'
        ? tls.connect({ host: upstream.host, port: upstream.port, rejectUnauthorized: false })
        : net.connect({ host: upstream.host, port: upstream.port })

    let settled = false
    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(err)
    }

    socket.setTimeout(timeoutMs, () => fail(new Error('HTTP 代理连接超时')))
    socket.once('error', fail)

    const connectEvent = upstream.protocol === 'https' ? 'secureConnect' : 'connect'
    socket.once(connectEvent, () => {
      const headers = [
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
        `Host: ${targetHost}:${targetPort}`,
        'Proxy-Connection: keep-alive'
      ]
      if (upstream.username || upstream.password) {
        const token = Buffer.from(
          `${upstream.username || ''}:${upstream.password || ''}`,
          'utf8'
        ).toString('base64')
        headers.push(`Proxy-Authorization: Basic ${token}`)
      }
      socket.write(headers.join('\r\n') + '\r\n\r\n')

      let rawHeader = Buffer.alloc(0)
      const onData = (chunk: Buffer): void => {
        rawHeader = Buffer.concat([rawHeader, chunk])
        const headerEnd = rawHeader.indexOf('\r\n\r\n')
        if (headerEnd !== -1) {
          socket.off('data', onData)
          const statusLine = rawHeader.subarray(0, rawHeader.indexOf('\r\n')).toString('utf8')
          const match = statusLine.match(/^HTTP\/\d\.\d\s+(\d+)/i)
          const statusCode = match ? Number(match[1]) : 0
          if (statusCode !== 200) {
            fail(
              new Error(
                statusCode === 407
                  ? 'HTTP 代理账号密码认证失败 (407)'
                  : `HTTP 代理握手失败: ${statusLine}`
              )
            )
            return
          }
          const leftover = rawHeader.subarray(headerEnd + 4)
          if (leftover.length > 0) {
            socket.unshift(leftover)
          }
          socket.setTimeout(0)
          settled = true
          resolve(socket)
        }
      }
      socket.on('data', onData)
    })
  })
}

export function openUpstreamTunnel(
  upstream: InlineProxy,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000
): Promise<net.Socket> {
  if (upstream.protocol === 'socks5') {
    return connectSocks5Tunnel(upstream, targetHost, targetPort, timeoutMs)
  }
  return connectHttpProxyTunnel(upstream, targetHost, targetPort, timeoutMs)
}

interface ActiveBridge {
  server: http.Server
  localPort: number
  sockets: Set<net.Socket>
}

export class ProxyBridgeManager {
  private bridges = new Map<string, ActiveBridge>()

  /**
   * Spin up a local loopback HTTP/CONNECT proxy on 127.0.0.1:<randomPort>
   * that transparently bridges traffic to an authenticated SOCKS5/HTTP/HTTPS upstream.
   */
  async ensureBridge(key: string, upstream: InlineProxy): Promise<number> {
    await this.stopBridge(key)

    const sockets = new Set<net.Socket>()
    const server = http.createServer(async (req, res) => {
      // Plain HTTP forwarding through tunnel
      try {
        const parsed = new URL(req.url || '/')
        const targetHost = parsed.hostname
        const targetPort = Number(parsed.port) || 80
        const upstreamSocket = await openUpstreamTunnel(upstream, targetHost, targetPort)
        sockets.add(upstreamSocket)
        upstreamSocket.once('close', () => sockets.delete(upstreamSocket))

        const pathAndQuery = (parsed.pathname || '/') + (parsed.search || '')
        const headerLines: string[] = [`${req.method} ${pathAndQuery} HTTP/1.1`]
        for (const [k, v] of Object.entries(req.headers)) {
          if (k.toLowerCase().startsWith('proxy-')) continue
          if (Array.isArray(v)) {
            for (const item of v) headerLines.push(`${k}: ${item}`)
          } else if (v !== undefined) {
            headerLines.push(`${k}: ${v}`)
          }
        }
        upstreamSocket.write(headerLines.join('\r\n') + '\r\n\r\n')
        req.pipe(upstreamSocket)
        upstreamSocket.pipe(res.socket!)
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(`Proxy Bridge Error: ${err instanceof Error ? err.message : String(err)}`)
      }
    })

    // HTTPS / WSS transparent TCP tunnel (preserves native browser TLS fingerprint)
    server.on('connect', async (req, clientSocket, head) => {
      const rawUrl = req.url || ''
      const idx = rawUrl.lastIndexOf(':')
      const targetHost = idx > 0 ? rawUrl.slice(0, idx) : rawUrl
      const targetPort = idx > 0 ? Number(rawUrl.slice(idx + 1)) || 443 : 443

      try {
        const upstreamSocket = await openUpstreamTunnel(upstream, targetHost, targetPort)
        sockets.add(upstreamSocket)
        upstreamSocket.once('close', () => sockets.delete(upstreamSocket))

        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head && head.length > 0) {
          upstreamSocket.write(head)
        }
        upstreamSocket.pipe(clientSocket)
        clientSocket.pipe(upstreamSocket)

        clientSocket.on('error', () => upstreamSocket.destroy())
        upstreamSocket.on('error', () => clientSocket.destroy())
      } catch {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n')
        clientSocket.destroy()
      }
    })

    server.on('connection', (sock) => {
      sockets.add(sock)
      sock.once('close', () => sockets.delete(sock))
    })

    const localPort = await new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        if (addr && typeof addr === 'object') {
          resolve(addr.port)
        } else {
          reject(new Error('无法绑定本地代理桥接端口'))
        }
      })
    })

    this.bridges.set(key, { server, localPort, sockets })
    return localPort
  }

  async stopBridge(key: string): Promise<void> {
    const existing = this.bridges.get(key)
    if (!existing) return
    this.bridges.delete(key)
    for (const s of existing.sockets) {
      s.destroy()
    }
    await new Promise<void>((resolve) => existing.server.close(() => resolve()))
  }

  async stopAll(): Promise<void> {
    const keys = Array.from(this.bridges.keys())
    await Promise.all(keys.map((k) => this.stopBridge(k)))
  }

  /**
   * Verify upstream proxy connectivity and detect exit IP, country, IANA timezone, and matching locales.
   */
  async checkProxy(upstream: InlineProxy): Promise<ProxyCheckResult> {
    const startTime = Date.now()
    try {
      // Primary HTTPS geo-IP lookup through the upstream tunnel: ipwho.is
      const data = await this.fetchJsonViaUpstream(upstream, 'https://ipwho.is/', 12000)
      if (data && data.success !== false && data.ip) {
        const latencyMs = Date.now() - startTime
        const countryCode = String(data.country_code || 'US')
        const timezone =
          (data.timezone && typeof data.timezone === 'object'
            ? String((data.timezone as Record<string, unknown>).id || '')
            : '') || 'America/New_York'
        const { lang, acceptLang } = deriveLocaleFromCountry(countryCode)
        return {
          ok: true,
          exitIp: String(data.ip),
          country: String(data.country || countryCode),
          countryCode,
          city: data.city ? String(data.city) : undefined,
          isp:
            data.connection && typeof data.connection === 'object'
              ? String((data.connection as Record<string, unknown>).isp || '')
              : undefined,
          timezone,
          lang,
          acceptLang,
          latencyMs
        }
      }
      throw new Error('主探测节点未返回有效 IP 数据，尝试备用节点')
    } catch (primaryErr) {
      // Fallback: ipinfo.io/json
      try {
        const fallbackStart = Date.now()
        const fb = await this.fetchJsonViaUpstream(upstream, 'https://ipinfo.io/json', 12000)
        if (fb && fb.ip) {
          const latencyMs = Date.now() - fallbackStart
          const countryCode = String(fb.country || 'US')
          const timezone = String(fb.timezone || 'America/New_York')
          const { lang, acceptLang } = deriveLocaleFromCountry(countryCode)
          return {
            ok: true,
            exitIp: String(fb.ip),
            country: countryCode,
            countryCode,
            city: fb.city ? String(fb.city) : undefined,
            isp: fb.org ? String(fb.org) : undefined,
            timezone,
            lang,
            acceptLang,
            latencyMs
          }
        }
      } catch {
        // Return original error for clarity
      }
      return {
        ok: false,
        error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
      }
    }
  }

  private fetchJsonViaUpstream(
    upstream: InlineProxy,
    targetUrl: string,
    timeoutMs: number
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(targetUrl)
      const isHttps = parsed.protocol === 'https:'
      const port = Number(parsed.port) || (isHttps ? 443 : 80)

      openUpstreamTunnel(upstream, parsed.hostname, port, timeoutMs)
        .then((rawSocket) => {
          const reqOptions: https.RequestOptions = {
            hostname: parsed.hostname,
            port,
            path: parsed.pathname + parsed.search,
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
            },
            createConnection: () =>
              isHttps
                ? tls.connect({
                    socket: rawSocket,
                    servername: parsed.hostname
                  })
                : rawSocket
          }

          const client = isHttps ? https : http
          const req = client.request(reqOptions, (res) => {
            const chunks: Buffer[] = []
            res.on('data', (c: Buffer) => chunks.push(c))
            res.on('end', () => {
              try {
                const text = Buffer.concat(chunks).toString('utf8')
                resolve(JSON.parse(text))
              } catch (e) {
                reject(new Error(`解析出口 IP 响应失败: ${e instanceof Error ? e.message : String(e)}`))
              }
            })
          })
          req.setTimeout(timeoutMs, () => {
            req.destroy(new Error('请求出口 IP 检测接口超时'))
          })
          req.on('error', reject)
          req.end()
        })
        .catch(reject)
    })
  }
}

/**
 * Smart parser supporting common proxy formats:
 * - socks5://user:pass@host:port
 * - http://host:port
 * - host:port:user:pass
 * - host:port
 */
export function parseProxyString(raw: string): InlineProxy | null {
  const line = raw.trim()
  if (!line) return null

  if (/^(socks5|https?):\/\//i.test(line)) {
    try {
      const u = new URL(line)
      const proto = u.protocol.replace(':', '').toLowerCase() as InlineProxy['protocol']
      return {
        protocol: proto,
        host: u.hostname,
        port: Number(u.port),
        username: u.username ? decodeURIComponent(u.username) : undefined,
        password: u.password ? decodeURIComponent(u.password) : undefined
      }
    } catch {
      return null
    }
  }

  const parts = line.split(':')
  if (parts.length >= 2) {
    const host = parts[0].trim()
    const port = Number(parts[1].trim())
    if (!host || !Number.isFinite(port)) return null
    const username = parts[2]?.trim() || undefined
    const password = parts.slice(3).join(':').trim() || undefined
    return {
      protocol: 'socks5',
      host,
      port,
      username,
      password
    }
  }
  return null
}
