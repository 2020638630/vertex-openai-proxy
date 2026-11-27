import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Blocks, Cpu, Image, Layers3, PanelLeftClose, PanelLeftOpen, Settings2 } from 'lucide-react'
import { api, isWorking, phaseLabel, phaseTone, type Health } from './api'

const Dashboard = lazy(() => import('./dashboard').then(module => ({ default: module.Dashboard })))
const Settings = lazy(() => import('./settings').then(module => ({ default: module.Settings })))
const Studio = lazy(() => import('./studio').then(module => ({ default: module.Studio })))

const links = [
  { path: '/dashboard', name: '用量看板', icon: Activity },
  { path: '/studio', name: '生图工作台', icon: Image },
  { path: '/model-settings', name: '模型与服务', icon: Settings2 },
]

function useColabHealth() {
  const [health, setHealth] = useState<Health>()
  const [error, setError] = useState('')
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<AbortController | undefined>(undefined)
  const interval = useRef(15000)
  const refresh = useCallback(async () => {
    window.clearTimeout(timer.current)
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const started = Date.now()
    try {
      const data = await api<Health>('/local/colab-health', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      })
      if (controller.signal.aborted) return
      setHealth(data)
      setError('')
      interval.current = isWorking(data.phase) ? 3000 : 15000
    } catch {
      if (!controller.signal.aborted) setError('无法查询 Colab 状态')
    } finally {
      if (!controller.signal.aborted) {
        timer.current = window.setTimeout(refresh, Math.max(0, interval.current - (Date.now() - started)))
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
    return () => {
      pending.current?.abort()
      window.clearTimeout(timer.current)
    }
  }, [refresh])

  function update(next: Health) {
    interval.current = isWorking(next.phase) ? 3000 : 15000
    setHealth(next)
    setError('')
  }

  return { health, error, refresh, update }
}

export function App() {
  const [compact, setCompact] = useState(() => localStorage.getItem('vertex-console.collapsed') === 'true')
  const [gateway, setGateway] = useState<boolean>()
  const colab = useColabHealth()
  const route = location.pathname === '/settings' ? '/model-settings' : location.pathname
  const active = links.find(link => link.path === route) || links[0]

  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    async function poll() {
      try {
        const result = await api<{ ok: boolean }>('/healthz', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        })
        if (!controller.signal.aborted) setGateway(result.ok)
      } catch {
        if (!controller.signal.aborted) setGateway(false)
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 15000)
      }
    }
    void poll()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [])

  function toggleSidebar() {
    localStorage.setItem('vertex-console.collapsed', String(!compact))
    setCompact(!compact)
  }

  return <div className={'app-shell' + (compact ? ' collapsed' : '')}>
    <aside className="sidebar">
      <a href="/dashboard" className="brand" title="Vertex 网关"><span className="brand-icon"><Layers3 size={19} /></span>
        <span className="brand-text"><strong>Vertex 网关</strong><small>本地控制台</small></span>
      </a>
      <nav aria-label="主导航">
        {links.map(({ path, name, icon: Icon }) => <a key={path} href={path} className="nav-link"
          title={name} aria-label={name} aria-current={active.path === path ? 'page' : undefined}>
          <Icon size={17} /><span>{name}</span>
        </a>)}
      </nav>
      <div className="sidebar-status">
        <div className={'service ' + (gateway === true ? 'good' : gateway === false ? 'bad' : '')}
          title={'网关端口 ' + (location.port || (location.protocol === 'https:' ? '443' : '80'))}>
          <Blocks size={15} /><span>网关 · {location.port || (location.protocol === 'https:' ? '443' : '80')}</span><i className="dot" />
        </div>
        <a href="/studio" className={'service ' + (colab.error ? 'bad' : phaseTone(colab.health))}
          title={colab.error || phaseLabel(colab.health)} aria-label={'Colab GPU · ' + (colab.error || phaseLabel(colab.health))}>
          <Cpu size={15} /><span>Colab GPU</span><i className="dot" />
        </a>
      </div>
    </aside>
    <div className="workspace">
      <div className="topbar">
        <button className="icon-button collapse-toggle" type="button" onClick={toggleSidebar}
          aria-label={compact ? '展开侧栏' : '折叠侧栏'} aria-expanded={!compact}>
          {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
        <span className="topbar-divider" /><span>{active.name}</span>
      </div>
      <main className="page">
        <Suspense fallback={<div className="panel empty">正在加载控制台…</div>}>
          {active.path === '/studio' ? <Studio colab={colab} /> :
            active.path === '/model-settings' ? <Settings /> : <Dashboard />}
        </Suspense>
      </main>
    </div>
  </div>
}
