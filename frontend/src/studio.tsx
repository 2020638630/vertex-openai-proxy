import * as AlertDialog from '@radix-ui/react-alert-dialog'
import * as Dialog from '@radix-ui/react-dialog'
import { Check, ChevronDown, Clipboard, Cpu, Download, Expand, ImageIcon, List, LockKeyhole, Play, Power, RefreshCw, RotateCcw, Share2, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, APIError, isWorking, message, phaseLabel, phaseTone, type Health } from './api'
import { deleteImage, readGallery, saveImage, type Parameters, type RecordImage } from './gallery'
import { Badge, Notice, PageHeader, SectionHeader } from './ui'

const model = 'qwen-image-2.1'
const styles = ['电影级光影', '中式仙境', '赛博朋克', '二次元立绘']
const presets = [
  { id: 'square', label: '1:1', width: 1024, height: 1024 },
  { id: 'wide', label: '16:9', width: 1280, height: 768 },
  { id: 'portrait', label: '3:4 立绘', width: 896, height: 1152 },
  { id: 'custom', label: '自定义', width: 0, height: 0 },
]

interface Colab {
  health?: Health
  error: string
  refresh: () => Promise<void>
  update: (health: Health) => void
}

function useElapsed(start?: number, frequency = 100) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (start === undefined) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), frequency)
    return () => window.clearInterval(timer)
  }, [start, frequency])
  return start === undefined ? 0 : Math.max(0, (now - start) / 1000)
}

function uptime(seconds: number) {
  const total = Math.floor(seconds)
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map(part => String(part).padStart(2, '0')).join(':')
}

interface ColabUsage {
  balance: number | null
  rate_per_hour: number | null
  active_assignments: number
  estimated_hours_left: number | null
}

function formatHours(hours: number | null) {
  if (hours === null || !Number.isFinite(hours)) return '未计费'
  if (hours < 1) return `约 ${Math.max(1, Math.round(hours * 60))} 分钟`
  return `约 ${hours.toFixed(1)} 小时`
}

function ColabCard({ colab, generating }: { colab: Colab; generating: boolean }) {
  const { health } = colab
  const [action, setAction] = useState<'start' | 'stop'>()
  const [actionError, setActionError] = useState('')
  const [logsOpen, setLogsOpen] = useState(false)
  const [logs, setLogs] = useState('')
  const [logError, setLogError] = useState('')
  const [logLoading, setLogLoading] = useState(false)
  const [usage, setUsage] = useState<ColabUsage>()
  const [usageLoading, setUsageLoading] = useState(false)
  const [usageError, setUsageError] = useState('')
  const phase = health?.phase
  const working = isWorking(phase)
  const elapsed = useElapsed(health?.started_at && phase !== 'error' ? Date.parse(health.started_at) : undefined, 1000)
  const controls = health?.colab_control_available && !colab.error && !action && !working

  async function loadUsage() {
    setUsageLoading(true)
    setUsageError('')
    try {
      setUsage(await api<ColabUsage>('/local/colab-usage', { signal: AbortSignal.timeout(16000) }))
    } catch (error) {
      setUsageError(message(error))
    } finally {
      setUsageLoading(false)
    }
  }

  useEffect(() => {
    if (health?.colab_control_available && phase === 'ready') {
      void loadUsage()
    }
  }, [health?.colab_control_available, phase])

  async function run(command: 'start' | 'stop') {
    setAction(command)
    setActionError('')
    try {
      if (command === 'start') {
        colab.update(await api<Health>('/local/colab-start', { method: 'POST' }))
      } else {
        await api('/local/colab-stop', { method: 'POST', signal: AbortSignal.timeout(80000) })
      }
    } catch (error) {
      setActionError(error instanceof APIError && error.status === 409 ? 'Colab 操作正在进行，请稍候。' : message(error))
    } finally {
      await colab.refresh()
      setAction(undefined)
    }
  }

  async function loadLogs() {
    setLogLoading(true)
    setLogError('')
    try {
      setLogs((await api<{ logs: string }>('/local/colab-logs', { signal: AbortSignal.timeout(12000) })).logs)
    } catch (error) {
      setLogError(message(error))
    } finally {
      setLogLoading(false)
    }
  }

  return <section className="panel colab-card">
    <div className="colab-heading">
      <span className="tile-icon"><Cpu size={19} /></span>
      <div><h2>Colab GPU</h2><p>{model}</p></div>
    </div>
    <div className="colab-status">
      <Badge tone={action ? 'warn' : colab.error ? 'bad' : phaseTone(health)} dot>
        {action === 'stop' ? '正在释放 GPU…' : action === 'start' ? '正在申请 L4…' : colab.error || phaseLabel(health)}
      </Badge>
      {health?.started_at && phase !== 'error' && <span title="已运行时长">{uptime(elapsed)}</span>}
    </div>
    <div className="colab-buttons">
      <button type="button" className="button primary" disabled={!controls || (phase !== 'idle' && phase !== 'error')}
        onClick={() => void run('start')}><Play size={15} />一键启动 Colab</button>
      <AlertDialog.Root>
        <AlertDialog.Trigger asChild>
          <button type="button" className="button danger" disabled={!controls || generating || phase === 'idle'}><Power size={15} />释放 GPU</button>
        </AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="overlay" />
          <AlertDialog.Content className="modal">
            <AlertDialog.Title>释放 Colab GPU？</AlertDialog.Title>
            <AlertDialog.Description>此操作会断开本机隧道并销毁远端运行时。再次生成前需要重新启动并加载模型。</AlertDialog.Description>
            <div className="actions dialog-actions">
              <AlertDialog.Cancel className="button">取消</AlertDialog.Cancel>
              <AlertDialog.Action className="button danger-filled" onClick={() => void run('stop')}>确认释放 GPU</AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
    {health && !health.colab_control_available && <p className="micro">本机未找到可用的 Colab CLI。</p>}
    {health?.colab_control_available && (phase === 'ready' || usage) && <div className="log-view" style={{ padding: '10px 12px', display: 'grid', gap: '8px' }}>
      <div className="log-heading">
        <span>Colab 点数与预估时长</span>
        <button type="button" className="icon-button" disabled={usageLoading} aria-label="刷新点数" onClick={() => void loadUsage()}>
          <RefreshCw size={13} />
        </button>
      </div>
      {usageError ? <span className="micro">{usageError}</span> : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', fontVariantNumeric: 'tabular-nums' }}>
        <div><div className="micro">剩余点数</div><strong>{usage?.balance != null ? usage.balance.toFixed(1) : (usageLoading ? '…' : '—')}</strong></div>
        <div><div className="micro">消耗速率</div><strong>{usage?.rate_per_hour != null ? `${usage.rate_per_hour.toFixed(2)}/h` : '—'}</strong></div>
        <div><div className="micro">预估可用</div><strong>{usage ? formatHours(usage.estimated_hours_left) : '—'}</strong></div>
      </div>}
    </div>}
    {(actionError || health?.last_error) && <Notice>{actionError || health?.last_error}</Notice>}
    <div className="colab-logs">
      <button className="button ghost" type="button" aria-expanded={logsOpen} disabled={!health?.colab_control_available}
        onClick={() => { setLogsOpen(!logsOpen); if (!logsOpen && !logLoading) void loadLogs() }}>
        <List size={15} />{logsOpen ? '收起日志' : '查看日志'}<ChevronDown size={13} />
      </button>
      {logsOpen && <div className="log-view">
        <div className="log-heading"><span>最近 30 行</span><button type="button" className="icon-button" disabled={logLoading} aria-label="刷新日志" onClick={() => void loadLogs()}><RefreshCw size={14} /></button></div>
        <pre>{logLoading ? '正在读取…' : logError || logs || '暂无日志'}</pre>
      </div>}
    </div>
  </section>
}

interface ShareState {
  available: boolean
  running: boolean
  url: string
  username: string
  password: string
  max_images: number
  error: string | null
}

function ShareCard({ visible }: { visible: boolean }) {
  const [state, setState] = useState<ShareState>()
  const [maxImages, setMaxImages] = useState(20)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!visible) return
    let active = true
    api<ShareState>('/local/studio-share').then(data => {
      if (active) setState(data)
    }).catch(() => {})
    return () => { active = false }
  }, [visible])

  if (!visible || (state && !state.available)) return null

  async function toggle(start: boolean) {
    setBusy(true)
    setErr('')
    setCopied(false)
    try {
      const next = start
        ? await api<ShareState>('/local/studio-share/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(35000),
            body: JSON.stringify({ max_images: maxImages }),
          })
        : await api<ShareState>('/local/studio-share/stop', { method: 'POST', signal: AbortSignal.timeout(15000) })
      setState(next)
    } catch (error) {
      setErr(message(error))
    } finally {
      setBusy(false)
    }
  }

  async function copyInvite() {
    if (!state?.url) return
    const text = `生图工作台临时链接：${state.url}\n账号：${state.username}\n密码：${state.password}\n（本次限额 ${state.max_images} 张，用完即失效）`
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setErr('无法写入剪贴板，请手动复制。')
    }
  }

  return <section className="panel colab-card">
    <div className="colab-heading">
      <span className="tile-icon"><Share2 size={18} /></span>
      <div><h2>临时外网分享</h2><p>仅开放生图 · 随机密码保护</p></div>
    </div>
    <div className="colab-status">
      <Badge tone={busy ? 'warn' : state?.running ? 'good' : ''} dot>
        {busy ? '正在处理…' : state?.running ? '分享进行中' : '未开启'}
      </Badge>
      {state?.running && <span className="micro">限额 {state.max_images} 张</span>}
    </div>
    {!state?.running ? <>
      <label className="field">本次分享最多生图张数
        <input type="number" min={1} max={200} value={maxImages} disabled={busy}
          onChange={e => setMaxImages(Math.max(1, Math.min(200, Number(e.target.value) || 20)))} />
      </label>
      <div className="colab-buttons">
        <button type="button" className="button primary" disabled={busy} onClick={() => void toggle(true)}>
          <Share2 size={15} />生成临时分享链接
        </button>
      </div>
    </> : <>
      <div className="log-view" style={{ padding: '10px 12px', display: 'grid', gap: '6px', fontSize: '12px' }}>
        <div style={{ wordBreak: 'break-all' }}><strong>链接：</strong>{state.url}</div>
        <div><strong>账号：</strong><code>{state.username}</code> &nbsp; <strong>密码：</strong><code>{state.password}</code></div>
      </div>
      <div className="colab-buttons">
        <button type="button" className="button primary" onClick={() => void copyInvite()}>
          {copied ? <Check size={15} /> : <Clipboard size={15} />}{copied ? '已复制分享信息' : '复制链接与密码'}
        </button>
        <button type="button" className="button danger" disabled={busy} onClick={() => void toggle(false)}>
          <Power size={15} />撤销分享
        </button>
      </div>
    </>}
    {(err || state?.error) && <Notice>{err || state?.error}</Notice>}
  </section>
}

function useImageUrl(image?: Blob) {
  const [entry, setEntry] = useState<{ blob: Blob; url: string }>()
  useEffect(() => {
    if (!image) { setEntry(undefined); return }
    const url = URL.createObjectURL(image)
    setEntry({ blob: image, url })
    return () => URL.revokeObjectURL(url)
  }, [image])
  return entry?.blob === image ? entry?.url : undefined
}

function Thumbnail({ record, disabled, select }: { record: RecordImage; disabled: boolean; select: () => void }) {
  const url = useImageUrl(record.image)
  return <button className="thumbnail" type="button" disabled={disabled} onClick={select}
    title={record.prompt} aria-label={'查看历史图片 · ' + record.prompt}>
    <img src={url} alt="" loading="lazy" />
    <span>{record.width} × {record.height}</span>
  </button>
}

export function Studio({ colab }: { colab: Colab }) {
  const [prompt, setPrompt] = useState('')
  const [preset, setPreset] = useState('square')
  const [width, setWidth] = useState('1024')
  const [height, setHeight] = useState('1024')
  const [steps, setSteps] = useState(30)
  const [seed, setSeed] = useState('-1')
  const [key, setKey] = useState('')
  const [needsKey, setNeedsKey] = useState(false)
  const [history, setHistory] = useState<RecordImage[]>([])
  const [selected, setSelected] = useState<RecordImage>()
  const [lightbox, setLightbox] = useState(false)
  const [busySince, setBusySince] = useState<number>()
  const [formError, setFormError] = useState('')
  const [galleryError, setGalleryError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [removing, setRemoving] = useState(false)
  const [lastSeed, setLastSeed] = useState<number>()
  const inFlight = useRef(false)
  const busy = busySince !== undefined
  const elapsed = useElapsed(busySince)
  const url = useImageUrl(selected?.image)
  const ready = !colab.error && colab.health?.phase === 'ready' && colab.health.status === 'ok'

  useEffect(() => {
    let active = true
    readGallery().then(rows => {
      if (!active) return
      setHistory(rows)
      setSelected(rows[0])
      setLastSeed(rows[0]?.seed)
    }).catch(() => { if (active) setGalleryError('无法读取浏览器本地画廊。') })
    return () => { active = false }
  }, [])

  function choosePreset(id: string) {
    setPreset(id)
    const entry = presets.find(item => item.id === id)
    if (entry?.width) {
      setWidth(String(entry.width))
      setHeight(String(entry.height))
    }
  }

  function reuse(record: Parameters) {
    setPrompt(record.prompt)
    setWidth(String(record.width))
    setHeight(String(record.height))
    setSteps(record.steps)
    setSeed(String(record.seed))
    setPreset(presets.find(item => item.width === record.width && item.height === record.height)?.id || 'custom')
    setFormError('')
    setLightbox(false)
    setFeedback('已回填生图参数')
  }

  async function generate() {
    if (!ready || inFlight.current) return
    setFormError('')
    setFeedback('')
    const dimensions = [Number(width), Number(height)]
    const requestedSeed = Number(seed)
    if (!prompt.trim()) { setFormError('请输入提示词。'); return }
    if (dimensions.some(n => !Number.isInteger(n) || n < 256 || n > 2048 || n % 8 !== 0)) {
      setFormError('宽和高须在 256–2048 之间，且为 8 的倍数。'); return
    }
    if (!seed.trim() || !Number.isSafeInteger(requestedSeed) || requestedSeed < -1) {
      setFormError('Seed 必须为 -1 或非负安全整数。'); return
    }
    if (needsKey && !key.trim()) { setFormError('请输入网关的 Bearer 密钥。'); return }
    const [w, h] = dimensions
    // Send a concrete random seed so it can be reused even when the upstream omits it.
    const actualSeed = requestedSeed === -1 ? crypto.getRandomValues(new Uint32Array(1))[0] : requestedSeed
    const started = Date.now()
    inFlight.current = true
    setBusySince(started)
    try {
      const result = await api<{ data: { b64_json?: string }[] }>('/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key.trim() ? { Authorization: 'Bearer ' + key.trim() } : {}) },
        signal: AbortSignal.timeout(900000),
        body: JSON.stringify({ model, prompt: prompt.trim(), size: w + 'x' + h, n: 1, steps, seed: actualSeed, response_format: 'b64_json' }),
      })
      const encoded = result.data?.[0]?.b64_json
      if (!encoded) throw new Error('生图服务未返回 PNG 图片。')
      const image = new Blob([Uint8Array.from(atob(encoded), char => char.charCodeAt(0))], { type: 'image/png' })
      const created = Date.now()
      const record = {
        id: new Date(created).toISOString() + '-' + crypto.randomUUID(),
        created, elapsed: (created - started) / 1000, image, prompt: prompt.trim(),
        width: w, height: h, steps, seed: actualSeed,
      }
      setSelected(record)
      setLastSeed(actualSeed)
      try {
        await saveImage(record)
        setHistory(await readGallery())
        setGalleryError('')
      } catch {
        setGalleryError('图片已生成，本地画廊保存失败。可从预览下载。')
      }
    } catch (error) {
      if (error instanceof APIError && error.status === 401) setNeedsKey(true)
      setFormError(message(error))
    } finally {
      inFlight.current = false
      setBusySince(undefined)
    }
  }

  async function remove(record: RecordImage) {
    setRemoving(true)
    try {
      await deleteImage(record.id)
      const rows = await readGallery()
      setHistory(rows)
      setSelected(current => current?.id === record.id ? rows[0] : current)
      setLightbox(false)
      setGalleryError('')
    } catch {
      setGalleryError('无法删除本地图片，请重试。')
    } finally {
      setRemoving(false)
    }
  }

  async function copy(record: RecordImage) {
    try {
      await navigator.clipboard.writeText(JSON.stringify({
        model, prompt: record.prompt, size: record.width + 'x' + record.height, steps: record.steps, seed: record.seed,
      }, null, 2))
      setFeedback('已复制提示词与参数')
    } catch {
      setFeedback('浏览器无法写入剪贴板')
    }
  }

  return <>
    <PageHeader title="生图工作台" description="用 Qwen-Image-2.1 生成图片，查看并复用本地历史。" />
    <div className="studio-grid">
      <div className="studio-controls">
        <ColabCard colab={colab} generating={busy} />
        <ShareCard visible={Boolean(colab.health?.colab_control_available)} />
        <form className="panel parameter-card" onSubmit={event => { event.preventDefault(); void generate() }}>
          <SectionHeader title="生成参数" />
          <label className="field">提示词
            <textarea placeholder="描述场景、主体、光线与构图…" rows={5} value={prompt} onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => {
                if (event.ctrlKey && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }
              }} />
          </label>
          <div className="style-tags">{styles.map(style => <button type="button" className="chip" key={style}
            onClick={() => setPrompt(value => value.includes(style) ? value : [value.trim(), style].filter(Boolean).join('，'))}>{style}</button>)}</div>
          <fieldset>
            <legend>画幅</legend>
            <div className="presets">{presets.map(item => <button key={item.id} type="button" aria-pressed={preset === item.id}
              className="preset" onClick={() => choosePreset(item.id)}>
              <span className={'shape ' + item.id} /><strong>{item.label}</strong>
              {item.width > 0 && <small>{item.width}×{item.height}</small>}
            </button>)}</div>
            {preset === 'custom' && <div className="dimensions">
              <label className="field">宽度<input type="number" min="256" max="2048" step="8" required value={width} onChange={event => setWidth(event.target.value)} /></label>
              <label className="field">高度<input type="number" min="256" max="2048" step="8" required value={height} onChange={event => setHeight(event.target.value)} /></label>
            </div>}
          </fieldset>
          <details className="advanced">
            <summary>高级参数<ChevronDown size={15} /></summary>
            <label className="field">采样步数 <output>{steps}</output><input type="range" min="10" max="50" value={steps} onChange={event => setSteps(Number(event.target.value))} /></label>
            <label className="field">Seed（-1 随机）<input type="number" min="-1" step="1" value={seed} onChange={event => setSeed(event.target.value)} /></label>
            <button type="button" className="button ghost" disabled={lastSeed === undefined} onClick={() => setSeed(String(lastSeed))}><LockKeyhole size={14} />锁定上次种子</button>
          </details>
          {needsKey && <label className="field">网关 Bearer 密钥<input type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} /></label>}
          <button type="submit" className="button primary generate" disabled={!ready || busy}><Sparkles size={16} />{busy ? '正在生成…' : '生成图片'}<kbd>Ctrl ↵</kbd></button>
          {!ready && <p className="micro">请先启动 Colab L4</p>}
          {formError && <Notice>{formError}</Notice>}
        </form>
      </div>
      <div className="studio-preview">
        <section className="panel canvas-panel">
          <SectionHeader title="主画布" actions={selected && !busy && <button className="icon-button" type="button" aria-label="全屏预览" onClick={() => setLightbox(true)}><Expand size={17} /></button>} />
          <div className="canvas" aria-busy={busy}>
            {busy ? <div className="canvas-placeholder"><span className="canvas-skeleton" aria-hidden="true" />
              <strong><span role="status">正在推理</span> <span aria-hidden="true">{elapsed.toFixed(1)}s…</span></strong></div> :
              selected ? <button type="button" className="canvas-image" aria-label="打开图片灯箱" onClick={() => setLightbox(true)}><img src={url} alt={selected.prompt} /></button> :
                <div className="canvas-placeholder"><span className="placeholder-icon"><ImageIcon size={30} /></span><strong>等待生成图片</strong><span>填写提示词并生成，或从历史画廊选择图片。</span></div>}
          </div>
          {selected && !busy && <div className="preview-footer">
            <div className="image-meta"><strong>{selected.width} × {selected.height}</strong><span>{selected.steps} 步 · Seed {selected.seed} · {selected.elapsed.toFixed(1)}s</span></div>
            <div className="actions">
              {url && <a className="button" href={url} download={'qwen-' + selected.seed + '.png'}><Download size={15} />下载 PNG</a>}
              <button className="button" type="button" onClick={() => void copy(selected)}><Clipboard size={15} />复制参数</button>
            </div>
          </div>}
          {feedback && <p className="micro" role="status">{feedback}</p>}
        </section>
        <section className="panel history-panel">
          <SectionHeader title="本地历史画廊" actions={<Badge>{history.length} / 50</Badge>} />
          {galleryError && <Notice>{galleryError}</Notice>}
          {history.length > 0 ? <div className="gallery-grid">{history.map(record => <Thumbnail key={record.id} record={record} disabled={busy}
            select={() => { setSelected(record); setLightbox(true) }} />)}</div> : <div className="empty">暂无历史图片</div>}
        </section>
      </div>
    </div>
    {selected && <Dialog.Root open={lightbox} onOpenChange={setLightbox}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="lightbox">
          <Dialog.Title>图片预览</Dialog.Title>
          <Dialog.Description>{selected.prompt}</Dialog.Description>
          <Dialog.Close className="icon-button dialog-close" aria-label="关闭预览"><X /></Dialog.Close>
          <img src={url} alt={selected.prompt} />
          <div className="actions">
            <button className="button primary" type="button" onClick={() => reuse(selected)}><RotateCcw size={15} />复用参数</button>
            {url && <a className="button" href={url} download={'qwen-' + selected.seed + '.png'}><Download size={15} />下载 PNG</a>}
            {history.some(item => item.id === selected.id) && <button className="button danger" type="button" disabled={removing} onClick={() => void remove(selected)}><Trash2 size={15} />删除</button>}
          </div>
          {galleryError && <Notice>{galleryError}</Notice>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
  </>
}
