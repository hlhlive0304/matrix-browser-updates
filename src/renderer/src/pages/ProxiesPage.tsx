import React, { useState } from 'react'
import { Plus, RefreshCw, Trash2, CheckCircle2, XCircle, Upload } from 'lucide-react'
import type { InlineProxy, ProxyConfig } from '@shared/types'
import type { ToastMessage } from '../App'

interface ProxiesPageProps {
  proxies: ProxyConfig[]
  onRefresh: () => Promise<void>
  notify: (type: ToastMessage['type'], text: string) => void
}

export function ProxiesPage({
  proxies,
  onRefresh,
  notify
}: ProxiesPageProps): React.JSX.Element {
  const [batchModalOpen, setBatchModalOpen] = useState(false)
  const [batchText, setBatchText] = useState('')
  const [defaultProto, setDefaultProto] = useState<InlineProxy['protocol']>('socks5')
  const [checkingIds, setCheckingIds] = useState<Set<string>>(new Set())

  const handleCheckOne = async (id: string): Promise<void> => {
    setCheckingIds((prev) => new Set(prev).add(id))
    try {
      const res = await window.matrixApi.checkSavedProxy(id)
      if (res.ok) {
        notify(
          'success',
          `代理连通正常 (${res.latencyMs}ms) · 出口 IP: ${res.exitIp} (${res.country} / ${res.timezone})`
        )
      } else {
        notify('error', `代理连接失败: ${res.error}`)
      }
      await onRefresh()
    } finally {
      setCheckingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const handleCheckAll = async (): Promise<void> => {
    for (const p of proxies) {
      void handleCheckOne(p.id)
    }
  }

  const handleBatchImport = async (): Promise<void> => {
    if (!batchText.trim()) return
    const created = await window.matrixApi.batchImportProxies(batchText, defaultProto)
    if (created.length === 0) {
      notify('error', '未能识别有效的代理行，请检查格式')
      return
    }
    notify('success', `成功批量导入 ${created.length} 条独立代理`)
    setBatchText('')
    setBatchModalOpen(false)
    await onRefresh()
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">独立代理 IP 池管理</h1>
          <p className="text-xs text-zinc-400 mt-1">
            内置本地认证转发桥接，原生支持带账密的 SOCKS5 / HTTP / HTTPS 住宅代理，绝不篡改浏览器底层 TLS 指纹
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {proxies.length > 0 && (
            <button
              onClick={() => void handleCheckAll()}
              className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              一键全部测速验真
            </button>
          )}
          <button
            onClick={() => setBatchModalOpen(true)}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            添加 / 批量导入代理
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900/80 text-[11px] uppercase text-zinc-400">
              <th className="py-3 px-4">备注名称</th>
              <th className="py-3 px-4">协议与服务器</th>
              <th className="py-3 px-4">认证账号</th>
              <th className="py-3 px-4">检测出口 IP & 国家</th>
              <th className="py-3 px-4">自动匹配时区 / 语言</th>
              <th className="py-3 px-4">状态 & 延迟</th>
              <th className="py-3 px-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 text-xs">
            {proxies.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-16 text-center text-zinc-500">
                  代理池暂无数据，点击右上角「添加 / 批量导入代理」粘贴你的静态住宅 IP
                </td>
              </tr>
            ) : (
              proxies.map((px) => {
                const checking = checkingIds.has(px.id)
                return (
                  <tr key={px.id} className="hover:bg-zinc-800/30">
                    <td className="py-3.5 px-4 font-medium text-zinc-100">{px.name}</td>
                    <td className="py-3.5 px-4 font-mono text-zinc-300">
                      <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] mr-1.5">
                        {px.protocol.toUpperCase()}
                      </span>
                      {px.host}:{px.port}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-zinc-400">
                      {px.username || '免密'}
                    </td>
                    <td className="py-3.5 px-4">
                      {px.lastExitIp ? (
                        <span className="text-emerald-300 font-mono">
                          {px.lastExitIp} ({px.lastCountry})
                        </span>
                      ) : (
                        <span className="text-zinc-500">未检测</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-zinc-400">
                      {px.lastTimezone ? `${px.lastTimezone} · ${px.lastLang}` : '-'}
                    </td>
                    <td className="py-3.5 px-4">
                      {px.status === 'ok' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          正常 ({px.lastLatencyMs}ms)
                        </span>
                      ) : px.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <XCircle className="w-3.5 h-3.5" />
                          连接异常
                        </span>
                      ) : (
                        <span className="text-zinc-500">待测试</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          disabled={checking}
                          onClick={() => void handleCheckOne(px.id)}
                          className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                        >
                          {checking ? '检测中...' : '测速验 IP'}
                        </button>
                        <button
                          onClick={async () => {
                            await window.matrixApi.deleteProxy(px.id)
                            await onRefresh()
                          }}
                          className="p-1.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-zinc-800 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {batchModalOpen && (
        <div className="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl bg-zinc-900 border border-zinc-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
                <Upload className="w-4 h-4 text-indigo-400" />
                批量导入独立代理 IP
              </h3>
              <button
                onClick={() => setBatchModalOpen(false)}
                className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                关闭
              </button>
            </div>
            <div className="text-xs text-zinc-400 space-y-1">
              <p>每行粘贴一条代理，支持以下全部常见格式：</p>
              <p className="font-mono text-[11px] text-zinc-300 bg-zinc-950 p-2 rounded-lg border border-zinc-800">
                socks5://username:password@198.51.100.10:1080
                <br />
                http://username:password@198.51.100.11:8080
                <br />
                198.51.100.12:1080:username:password
              </p>
            </div>

            <div className="flex items-center gap-3 text-xs">
              <span className="text-zinc-400">无协议前缀行的默认协议:</span>
              <select
                value={defaultProto}
                onChange={(e) => setDefaultProto(e.target.value as InlineProxy['protocol'])}
                className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-100"
              >
                <option value="socks5">SOCKS5</option>
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
              </select>
            </div>

            <textarea
              rows={8}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              placeholder="在此粘贴一行或多行代理信息..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 font-mono text-xs text-zinc-200 outline-none focus:border-indigo-500"
            />

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setBatchModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={() => void handleBatchImport()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
              >
                确认导入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
