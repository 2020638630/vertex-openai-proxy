import * as Switch from '@radix-ui/react-switch'
import * as Tabs from '@radix-ui/react-tabs'
import { Box, ChevronRight, ImageIcon, MessageSquare, Plus, RefreshCw, Search } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api, compact, dollars, message, number, put } from './api'
import { Badge, Notice, PageHeader, SectionHeader, Sheet } from './ui'

interface Provider { name: string; models: string[]; upstream_models: string[]; configured: boolean; enabled: boolean; kind: 'image' | 'chat' }
interface Inventory { providers: Provider[]; native_models: string[] }
interface Price { currency: string; input: number; output: number; cached_input: number | null }
interface Prices { prices: Record<string, Price>; currencies: string[]; used_models: string[] }
interface Budget { mode: 'warn' | 'block'; rpm: number; daily_req: number; daily_tokens: number; daily_uncached: number; daily_cost: number; hard_mult: number }

const tabs = [
  ['channels', '兼容通道'],
  ['pricing', '模型价格'],
  ['budget', '全局限额'],
  ['native', '原生模型'],
] as const

function activeTab() {
  const tab = new URLSearchParams(location.search).get('tab')
  return tabs.find(([id]) => id === tab)?.[0] || 'channels'
}

function SearchInput({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <label className="search"><Search size={16} /><input type="search" placeholder={label} aria-label={label}
    value={value} onChange={event => onChange(event.target.value)} /></label>
}

const providerPath = (name: string) => '/local/provider-settings/' + encodeURIComponent(name)
const states = { all: '全部状态', enabled: '已启用', disabled: '已暂停', unconfigured: '未配置' }
const stateOf = (provider: Provider) => !provider.configured ? 'unconfigured' : provider.enabled ? 'enabled' : 'disabled'

function Channels({ providers, setProviders, reload }: {
  providers: Provider[]; setProviders: (update: (current: Provider[]) => Provider[]) => void; reload: () => Promise<void>
}) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [editor, setEditor] = useState<Provider>()
  const [saving, setSaving] = useState('')
  const [list, setList] = useState('')
  const [error, setError] = useState('')
  const [editError, setEditError] = useState('')
  const visible = providers.filter(provider =>
    (filter === 'all' || filter === stateOf(provider)) &&
    [provider.name, ...provider.models].some(name => name.toLowerCase().includes(search.trim().toLowerCase())))

  async function toggle(provider: Provider, enabled: boolean) {
    setSaving(provider.name)
    setError('')
    try {
      await put(providerPath(provider.name), { enabled })
      setProviders(current => current.map(item => item.name === provider.name ? { ...item, enabled } : item))
    } catch (error) {
      setError(message(error))
    } finally {
      setSaving('')
    }
  }

  async function saveModels(provider: Provider) {
    setSaving(provider.name)
    setEditError('')
    try {
      const models = [...new Set(list.split(/\r?\n/).map(line => line.trim()).filter(Boolean))]
      await put(providerPath(provider.name) + '/models', { models })
      setProviders(current => current.map(item => item.name === provider.name
        ? { ...item, models: models.map(name => provider.name + '/' + name), upstream_models: models } : item))
      setEditor(undefined)
      await reload()
    } catch (error) {
      setEditError(message(error))
    } finally {
      setSaving('')
    }
  }

  return <>
    <div className="toolbar">
      <SearchInput value={search} onChange={setSearch} label="搜索通道或模型" />
      <select className="appearance-none" aria-label="通道状态" value={filter} onChange={event => setFilter(event.target.value)}>
        {Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
    {error && <Notice>{error}</Notice>}
    {visible.length > 0 ? <div className="channel-grid">{visible.map(provider => {
      const state = stateOf(provider)
      const Icon = provider.kind === 'image' ? ImageIcon : MessageSquare
      return <article className="panel channel-card" key={provider.name}>
        <div className="channel-head">
          <span className="tile-icon"><Icon size={18} /></span>
          <Switch.Root type="button" className="switch" checked={provider.configured && provider.enabled}
            disabled={!provider.configured || Boolean(saving)} aria-label={provider.name + ' 接单开关'}
            onCheckedChange={enabled => void toggle(provider, enabled)}><Switch.Thumb /></Switch.Root>
        </div>
        <h3>{provider.name}</h3>
        <div className="actions"><Badge>{provider.kind === 'image' ? '生图' : '聊天'}</Badge>
          <Badge dot tone={state === 'enabled' ? 'good' : state === 'disabled' ? 'warn' : ''}>{states[state]}</Badge></div>
        <div className="channel-foot">
          <span>{quantityForCount(provider.models.length)} 个模型</span>
          <button className="button ghost" type="button" onClick={() => { setEditor(provider); setList(provider.upstream_models.join('\n')); setEditError('') }}>
            管理模型<ChevronRight size={15} />
          </button>
        </div>
      </article>
    })}</div> : <div className="panel empty">没有匹配的兼容通道</div>}
    {editor && <Sheet title={'管理模型 · ' + editor.name} description="填写上游模型 ID，每行一个。保存后更新模型发现和路由。"
      onClose={() => { if (!saving) setEditor(undefined) }}>
      <form className="editor-form" onSubmit={event => { event.preventDefault(); void saveModels(editor) }}>
        <label className="field">上游模型列表<textarea rows={10} value={list} onChange={event => setList(event.target.value)} /></label>
        {editError && <Notice>{editError}</Notice>}
        <div className="actions"><button className="button primary" disabled={Boolean(saving)}>{saving ? '保存中…' : '保存模型列表'}</button>
          <button type="button" className="button" disabled={Boolean(saving)} onClick={() => setEditor(undefined)}>取消</button></div>
      </form>
    </Sheet>}
  </>
}

const quantityForCount = (value: number) => value >= 1000 ? number(value) + ' (' + compact(value) + ')' : number(value)

function Pricing({ data, inventory, reload, model }: { data: Prices; inventory?: Inventory; reload: () => Promise<void>; model: string | null }) {
  const [search, setSearch] = useState('')
  const [missingOnly, setMissingOnly] = useState(false)
  const [editor, setEditor] = useState<string | null>(model)
  const [feedback, setFeedback] = useState('')
  const allIds = [...new Set([
    ...Object.keys(data.prices), ...data.used_models, ...(inventory?.native_models || []),
    ...(inventory?.providers || []).flatMap(provider => provider.models), ...(model ? [model] : []),
  ])].sort((a, b) => a.localeCompare(b))
  const priceOf = (id: string) => id.endsWith(':free') ?
    { currency: 'USD', input: 0, output: 0, cached_input: 0 } : Object.hasOwn(data.prices, id) ? data.prices[id] : undefined
  const models = allIds.filter(id => id.toLowerCase().includes(search.trim().toLowerCase()) && (!missingOnly || !priceOf(id)))

  async function savePrice(next: Price & { model: string }) {
    await put('/local/model-prices', next)
    setEditor(null)
    const url = new URL(location.href)
    if (url.searchParams.has('model')) {
      url.searchParams.delete('model')
      history.replaceState(null, '', url)
    }
    setFeedback('已保存 ' + next.model + ' 的价格')
    await reload()
  }

  return <>
    <div className="toolbar">
      <SearchInput value={search} onChange={setSearch} label="搜索模型 ID" />
      <label className="check"><input type="checkbox" checked={missingOnly} onChange={event => setMissingOnly(event.target.checked)} />仅缺价</label>
      <button type="button" className="button primary toolbar-end" onClick={() => setEditor('')}><Plus size={16} />新增价格</button>
    </div>
    {feedback && <Notice tone="">{feedback}</Notice>}
    <div className="panel price-panel">
      <SectionHeader title="模型价格表" description="每百万 Token 的价格，按配置币种显示。" actions={<Badge>{models.length} 个模型</Badge>} />
      {models.length ? <table className="price-table">
        <thead><tr><th scope="col">模型 ID</th><th scope="col">币种</th><th scope="col">未缓存输入</th><th scope="col">输出</th><th scope="col">缓存命中</th></tr></thead>
        <tbody>{models.map(id => {
          const price = priceOf(id)
          return <tr key={id} className={editor === id ? 'selected' : ''} onClick={() => setEditor(id)}>
            <th scope="row"><button className="model-edit" type="button" onClick={event => { event.stopPropagation(); setEditor(id) }}>{id}</button>
              {!price && <Badge tone="warn">缺价</Badge>}</th>
            <td data-label="币种">{price?.currency ?? '—'}</td><td data-label="未缓存输入">{price ? number(price.input) : '—'}</td>
            <td data-label="输出">{price ? number(price.output) : '—'}</td><td data-label="缓存命中">{price?.cached_input != null ? number(price.cached_input) : '—'}</td>
          </tr>
        })}</tbody>
      </table> : <div className="empty">没有匹配的模型</div>}
    </div>
    {editor !== null && <PriceEditor key={editor} id={editor} price={priceOf(editor)} currencies={data.currencies}
      close={() => setEditor(null)} save={savePrice} />}
  </>
}

function PriceEditor({ id, price, currencies, close, save }: {
  id: string; price?: Price; currencies: string[]; close: () => void; save: (value: Price & { model: string }) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  return <Sheet title={id ? '编辑模型价格' : '新增模型价格'} description={id || '按所选币种填写每百万 Token 的价格。'}
    onClose={() => { if (!saving) close() }}>
    {id.endsWith(':free') ? <Notice tone="">免费模型固定按零费用记账。</Notice> :
      <form className="editor-form" onSubmit={async event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const cached = form.get('cached_input')
        setError(''); setSaving(true)
        try {
          await save({
            model: String(form.get('model')).trim(), currency: String(form.get('currency')),
            input: Number(form.get('input')), output: Number(form.get('output')),
            cached_input: cached === '' ? null : Number(cached),
          })
        } catch (error) { setError(message(error)) } finally { setSaving(false) }
      }}>
        <label className="field">模型 ID<input name="model" defaultValue={id} readOnly={Boolean(id)} required maxLength={200} /></label>
        <label className="field">币种<select className="appearance-none" name="currency" defaultValue={price?.currency || 'USD'}>{currencies.map(currency => <option key={currency}>{currency}</option>)}</select></label>
        {([['input', '未缓存输入'], ['output', '输出'], ['cached_input', '缓存命中（可留空）']] as const).map(([key, label]) =>
          <label className="field" key={key}>{label}<input name={key} type="number" min="0" max="1000000000" step="any" required={key !== 'cached_input'} defaultValue={price?.[key] ?? ''} /></label>)}
        {error && <Notice>{error}</Notice>}
        <div className="actions"><button className="button primary" disabled={saving}>{saving ? '保存中…' : '保存价格'}</button>
          <button className="button" type="button" disabled={saving} onClick={close}>取消</button></div>
      </form>}
  </Sheet>
}

const limits = [
  ['rpm', '每分钟请求数'], ['daily_req', '每日请求数'], ['daily_tokens', '每日总 Token'],
  ['daily_uncached', '每日未命中 Token'], ['daily_cost', '每日估算费用（USD）'], ['hard_mult', '硬限额倍数'],
] as const

function BudgetForm({ initial }: { initial: Budget }) {
  const [saved, setSaved] = useState(initial)
  const [values, setValues] = useState(() => Object.fromEntries(limits.map(([key]) => [key, String(initial[key])])))
  const [mode, setMode] = useState(initial.mode)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState({ text: '', error: false })

  function reset() {
    setMode(saved.mode)
    setValues(Object.fromEntries(limits.map(([key]) => [key, String(saved[key])])))
    setFeedback({ text: '', error: false })
  }

  return <form className="panel budget-panel" onSubmit={async event => {
    event.preventDefault()
    setSaving(true)
    setFeedback({ text: '', error: false })
    try {
      const result = await put<Budget>('/local/budget-settings', {
        mode, ...Object.fromEntries(limits.map(([key]) => [key, Number(values[key])])),
      })
      setSaved(result)
      setFeedback({ text: '限额已保存并生效', error: false })
    } catch (error) {
      setFeedback({ text: message(error), error: true })
    } finally {
      setSaving(false)
    }
  }}>
    <SectionHeader title="全局限额" description="适用于所有会话。限额数值为 0 时关闭对应限制。" />
    <label className="field budget-policy">限额策略
      <select className="appearance-none" value={mode} onChange={event => setMode(event.target.value as Budget['mode'])}><option value="warn">仅预警</option><option value="block">超限拦截</option></select>
    </label>
    <div className="budget-grid">
      {limits.map(([key, label]) => {
        const decimal = key === 'daily_cost' || key === 'hard_mult'
        const value = Number(values[key])
        return <label className="field" key={key}>{label}<span className="number-field">
          <input type="number" min="0" max={decimal ? 1000000000 : Number.MAX_SAFE_INTEGER} step={decimal ? 'any' : '1'} required
            value={values[key]} onChange={event => setValues(previous => ({ ...previous, [key]: event.target.value }))} />
          <output>{values[key] && Number.isFinite(value) ? key === 'daily_cost' ? dollars(value) : key === 'hard_mult' ? number(value) + '×' : compact(value) : '—'}</output>
        </span></label>
      })}
    </div>
    {feedback.text && <Notice tone={feedback.error ? 'bad' : ''}>{feedback.text}</Notice>}
    <div className="actions"><button className="button primary" disabled={saving}>{saving ? '保存中…' : '保存限额'}</button>
      <button className="button" type="button" disabled={saving} onClick={reset}>恢复上次保存值</button></div>
  </form>
}

function BudgetTab() {
  const [budget, setBudget] = useState<Budget>()
  const [error, setError] = useState('')
  async function load() {
    setError('')
    try { setBudget(await api<Budget>('/local/budget-settings')) }
    catch (error) { setError(message(error)) }
  }
  useEffect(() => { void load() }, [])
  if (error) return <Notice>{error} <button className="button" onClick={() => void load()}>重试</button></Notice>
  return budget ? <BudgetForm initial={budget} /> : <div className="panel empty">正在读取限额…</div>
}

export function Settings() {
  const [tab, setTab] = useState(activeTab)
  const [pointerTabFocus, setPointerTabFocus] = useState(false)
  const [inventory, setInventory] = useState<Inventory>()
  const [prices, setPrices] = useState<Prices>()
  const [inventoryError, setInventoryError] = useState('')
  const [priceError, setPriceError] = useState('')
  const [revision, setRevision] = useState(0)
  const [model, setModel] = useState(() => new URLSearchParams(location.search).get('model'))

  const loadInventory = useCallback(async () => {
    setInventoryError('')
    try { setInventory(await api<Inventory>('/local/provider-settings')) }
    catch (error) { setInventoryError(message(error)) }
  }, [])
  const loadPrices = useCallback(async () => {
    setPriceError('')
    try { setPrices(await api<Prices>('/local/model-prices')) }
    catch (error) { setPriceError(message(error)) }
  }, [])
  useEffect(() => { void loadInventory() }, [loadInventory])
  useEffect(() => { if (tab === 'pricing') void loadPrices() }, [tab, loadPrices])
  useEffect(() => {
    function sync() {
      setTab(activeTab())
      setModel(new URLSearchParams(location.search).get('model'))
    }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  function changeTab(next: string) {
    const url = new URL(location.href)
    url.searchParams.set('tab', next)
    url.searchParams.delete('model')
    history.pushState(null, '', url)
    setModel(null)
    setTab(activeTab())
  }

  function refresh() {
    void loadInventory()
    if (tab === 'pricing') void loadPrices()
    if (tab === 'budget') setRevision(value => value + 1)
  }

  return <>
    <PageHeader title="模型与服务" description="管理兼容通道、模型价格和网关限额。"
      actions={<button className="button" type="button" onClick={refresh}><RefreshCw size={15} />刷新</button>} />
    <Tabs.Root value={tab} onValueChange={changeTab}>
      <Tabs.List className="settings-tabs" aria-label="模型与服务" data-pointer-focus={pointerTabFocus || undefined}
        onPointerDownCapture={() => setPointerTabFocus(true)}
        onKeyDownCapture={() => setPointerTabFocus(false)}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPointerTabFocus(false) }}>
        {tabs.map(([id, label]) => <Tabs.Trigger key={id} value={id}
          className="focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-400">
          {label}
        </Tabs.Trigger>)}
      </Tabs.List>
      <Tabs.Content value="channels" className="tab-content">
        {inventoryError && <Notice>{inventoryError}</Notice>}
        {inventory ? <Channels providers={inventory.providers} reload={loadInventory}
          setProviders={update => setInventory(current => current && { ...current, providers: update(current.providers) })} /> :
          !inventoryError && <div className="panel empty">正在读取通道…</div>}
      </Tabs.Content>
      <Tabs.Content value="pricing" className="tab-content">
        {(priceError || inventoryError) && <Notice>{priceError || inventoryError}</Notice>}
        {prices ? <Pricing key={model || ''} data={prices} inventory={inventory} reload={loadPrices} model={model} /> :
          !priceError && <div className="panel empty">正在读取价格…</div>}
      </Tabs.Content>
      <Tabs.Content value="budget" className="tab-content"><BudgetTab key={revision} /></Tabs.Content>
      <Tabs.Content value="native" className="tab-content">
        {inventoryError && <Notice>{inventoryError}</Notice>}
        {inventory ? <section className="panel native-panel">
          <SectionHeader title="Vertex 原生模型" actions={<Badge>{inventory.native_models.length} 个模型</Badge>} />
          {inventory.native_models.length ? <div className="native-grid">{inventory.native_models.map(name => <div key={name}><Box size={17} /><span>{name}</span></div>)}</div> :
            <div className="empty">暂无原生模型</div>}
        </section> : !inventoryError && <div className="panel empty">正在读取原生模型…</div>}
      </Tabs.Content>
    </Tabs.Root>
  </>
}
