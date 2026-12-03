import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Cloud,
  Folder,
  Image as ImageIcon,
  Loader2,
  Search,
  Users,
  Film,
  X
} from 'lucide-react'
import type { DriveDownloadProgress, DriveFileItem, DriveStatus } from '@shared/types'

interface DrivePickerProps {
  kind: 'video' | 'images'
  /** allow selecting several files (image posts) */
  multi: boolean
  onClose: () => void
  /** receives local cached file paths + original names */
  onPicked: (paths: string[], names: string[]) => void
  notify: (type: 'success' | 'error' | 'info', text: string) => void
}

interface Crumb {
  id: string
  name: string
}

const ROOT: Crumb = { id: 'root', name: '我的云端硬盘' }
const SHARED: Crumb = { id: 'sharedWithMe', name: '与我共享' }

function fmtSize(n?: number): string {
  if (!n && n !== 0) return ''
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function DrivePicker({
  kind,
  multi,
  onClose,
  onPicked,
  notify
}: DrivePickerProps): React.JSX.Element {
  const [status, setStatus] = useState<DriveStatus | null>(null)
  const [crumbs, setCrumbs] = useState<Crumb[]>([ROOT])
  const [files, setFiles] = useState<DriveFileItem[]>([])
  const [nextToken, setNextToken] = useState<string | undefined>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [selected, setSelected] = useState<Map<string, DriveFileItem>>(new Map())
  const [downloading, setDownloading] = useState(false)
  const [progress, setProgress] = useState<Record<string, DriveDownloadProgress>>({})
  const reqSeq = useRef(0)

  const current = crumbs[crumbs.length - 1]

  const load = useCallback(
    async (folderId: string, q: string, pageToken?: string): Promise<void> => {
      const seq = ++reqSeq.current
      setLoading(true)
      setError('')
      try {
        const res = await window.matrixApi.driveList({ folderId, kind, query: q, pageToken })
        if (seq !== reqSeq.current) return
        setFiles((prev) => (pageToken ? [...prev, ...res.files] : res.files))
        setNextToken(res.nextPageToken)
      } catch (err) {
        if (seq !== reqSeq.current) return
        setError(err instanceof Error ? err.message : String(err))
        if (!pageToken) setFiles([])
        setNextToken(undefined)
      } finally {
        if (seq === reqSeq.current) setLoading(false)
      }
    },
    [kind]
  )

  useEffect(() => {
    void window.matrixApi.driveGetStatus().then(setStatus)
    return window.matrixApi.onDriveProgress((p) => {
      setProgress((prev) => ({ ...prev, [p.fileId]: p }))
    })
  }, [])

  useEffect(() => {
    if (status?.connected) void load(current.id, activeQuery)
  }, [status?.connected, current.id, activeQuery, load])

  const handleConnect = async (): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      notify('info', '已在系统浏览器中打开 Google 授权页，请完成登录授权…')
      const st = await window.matrixApi.driveConnect()
      setStatus(st)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  const openFolder = (item: DriveFileItem): void => {
    setActiveQuery('')
    setQuery('')
    setCrumbs((prev) => [...prev, { id: item.id, name: item.name }])
  }

  const goCrumb = (idx: number): void => {
    setActiveQuery('')
    setQuery('')
    setCrumbs((prev) => prev.slice(0, idx + 1))
  }

  const switchRoot = (root: Crumb): void => {
    setActiveQuery('')
    setQuery('')
    setCrumbs([root])
  }

  const toggle = (item: DriveFileItem): void => {
    setSelected((prev) => {
      const next = new Map(prev)
      if (next.has(item.id)) {
        next.delete(item.id)
      } else {
        if (!multi) next.clear()
        next.set(item.id, item)
      }
      return next
    })
  }

  const confirm = async (): Promise<void> => {
    const items = Array.from(selected.values())
    if (items.length === 0) return
    setDownloading(true)
    setError('')
    try {
      const paths = await window.matrixApi.driveDownload(
        items.map((i) => ({ id: i.id, name: i.name, size: i.size }))
      )
      onPicked(
        paths,
        items.map((i) => i.name)
      )
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDownloading(false)
    }
  }

  const KindIcon = kind === 'images' ? ImageIcon : Film

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6">
      <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl text-xs">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Cloud className="w-4 h-4 text-sky-400" />
            从 Google Drive 选择{kind === 'images' ? '图片' : '视频'}
            {status?.email && (
              <span className="ml-2 text-[11px] font-normal text-zinc-400">{status.email}</span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={downloading}
            className="text-zinc-400 hover:text-zinc-100 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!status ? (
          <div className="p-8 text-center text-zinc-500">加载中…</div>
        ) : !status.configured ? (
          <div className="p-8 text-center space-y-2 text-zinc-300 leading-relaxed">
            <div>尚未配置 Google Drive 授权。</div>
            <div className="text-zinc-500">
              请先到左侧「内核与设置」→「Google Drive 云盘」填入 OAuth 客户端 ID 与密钥并完成连接。
            </div>
          </div>
        ) : !status.connected ? (
          <div className="p-8 text-center space-y-3">
            <div className="text-zinc-300">
              {status.error || '尚未连接 Google Drive，点击下方按钮在系统浏览器中授权。'}
            </div>
            {error && <div className="text-rose-400">{error}</div>}
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              连接 Google Drive
            </button>
          </div>
        ) : (
          <>
            {/* Toolbar */}
            <div className="px-5 py-3 space-y-2.5 border-b border-zinc-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => switchRoot(ROOT)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer inline-flex items-center gap-1 ${
                    crumbs[0].id === 'root' ? 'bg-sky-500/20 text-sky-300' : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  <Cloud className="w-3.5 h-3.5" />
                  我的云端硬盘
                </button>
                <button
                  type="button"
                  onClick={() => switchRoot(SHARED)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer inline-flex items-center gap-1 ${
                    crumbs[0].id === 'sharedWithMe'
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  与我共享
                </button>
                <form
                  className="ml-auto flex items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault()
                    setActiveQuery(query.trim())
                  }}
                >
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="按文件名搜索（全盘）"
                    className="w-52 bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-1 text-zinc-100 outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    className="p-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>

              <div className="flex items-center gap-1 text-zinc-400 flex-wrap">
                {crumbs.length > 1 && !activeQuery && (
                  <button
                    type="button"
                    onClick={() => goCrumb(crumbs.length - 2)}
                    className="mr-1 text-zinc-300 hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                {activeQuery ? (
                  <span>
                    搜索「{activeQuery}」
                    <button
                      type="button"
                      onClick={() => {
                        setActiveQuery('')
                        setQuery('')
                      }}
                      className="ml-2 text-sky-400 hover:underline cursor-pointer"
                    >
                      清除
                    </button>
                  </span>
                ) : (
                  crumbs.map((c, i) => (
                    <React.Fragment key={c.id + i}>
                      {i > 0 && <ChevronRight className="w-3 h-3 text-zinc-600" />}
                      <button
                        type="button"
                        onClick={() => goCrumb(i)}
                        className={`cursor-pointer hover:text-zinc-100 ${
                          i === crumbs.length - 1 ? 'text-zinc-100' : ''
                        }`}
                      >
                        {c.name}
                      </button>
                    </React.Fragment>
                  ))
                )}
              </div>
            </div>

            {/* File list */}
            <div className="flex-1 overflow-y-auto px-3 py-2 min-h-[240px]">
              {error && <div className="px-2 py-2 text-rose-400">{error}</div>}
              {!error && !loading && files.length === 0 && (
                <div className="p-8 text-center text-zinc-500">
                  此处没有{kind === 'images' ? '图片' : '视频'}或文件夹
                </div>
              )}
              {files.map((f) => {
                const isSel = selected.has(f.id)
                const prog = progress[f.id]
                return (
                  <div
                    key={f.id}
                    onClick={() => (f.isFolder ? openFolder(f) : !downloading && toggle(f))}
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer ${
                      isSel ? 'bg-sky-500/15' : 'hover:bg-zinc-800/70'
                    }`}
                  >
                    {f.isFolder ? (
                      <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <KindIcon className="w-4 h-4 text-zinc-400 shrink-0" />
                    )}
                    <span className="flex-1 truncate text-zinc-100">{f.name}</span>
                    {!f.isFolder && (
                      <span className="text-zinc-500 w-20 text-right">{fmtSize(f.size)}</span>
                    )}
                    {!f.isFolder && downloading && prog && !prog.done && prog.total > 0 && (
                      <span className="text-sky-400 w-12 text-right">
                        {Math.floor((prog.received / prog.total) * 100)}%
                      </span>
                    )}
                    {!f.isFolder && (
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          isSel ? 'bg-sky-500 border-sky-500' : 'border-zinc-600'
                        }`}
                      >
                        {isSel && <Check className="w-3 h-3 text-white" />}
                      </span>
                    )}
                    {f.isFolder && <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />}
                  </div>
                )
              })}
              {loading && (
                <div className="p-4 text-center text-zinc-500 inline-flex w-full justify-center items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> 加载中…
                </div>
              )}
              {nextToken && !loading && (
                <button
                  type="button"
                  onClick={() => void load(current.id, activeQuery, nextToken)}
                  className="w-full py-2 text-sky-400 hover:underline cursor-pointer"
                >
                  加载更多
                </button>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-5 py-3 border-t border-zinc-800">
              <span className="text-zinc-400">
                已选 {selected.size} 个{multi ? '' : '（单选）'}
                {downloading && '，正在下载到本地缓存…'}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={downloading}
                  className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void confirm()}
                  disabled={selected.size === 0 || downloading}
                  className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer disabled:opacity-40 inline-flex items-center gap-1.5"
                >
                  {downloading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  下载并使用所选
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
