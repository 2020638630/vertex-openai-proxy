export type Phase = 'idle' | 'starting' | 'tunneling' | 'loading_model' | 'ready' | 'stopping' | 'error'

export interface Health {
  status?: string
  phase: Phase
  tunnel_running: boolean
  gpu: string | null
  model: string
  started_at: string | null
  last_error: string | null
  colab_control_available: boolean
}

export const phaseLabels: Record<Phase, string> = {
  idle: '未启动',
  starting: '正在申请 L4…',
  tunneling: '建立隧道…',
  loading_model: '模型加载中…',
  ready: 'NVIDIA L4 就绪',
  stopping: '正在释放 GPU…',
  error: '异常',
}

export const isWorking = (phase?: Phase) =>
  phase === 'starting' || phase === 'tunneling' || phase === 'loading_model' || phase === 'stopping'

export function phaseTone(health?: Health) {
  if (health?.phase === 'ready') return health.status === 'ok' ? 'good' : 'warn'
  if (health?.phase === 'error') return 'bad'
  return isWorking(health?.phase) ? 'warn' : ''
}

export function phaseLabel(health?: Health) {
  if (!health) return '检查中…'
  if (health.phase === 'ready') {
    if (health.status && health.status !== 'ok') return '服务暂不可达'
    return (health.gpu || 'NVIDIA L4') + ' 就绪'
  }
  return phaseLabels[health.phase]
}

export class APIError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(10000), ...init })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = Array.isArray(data?.detail) ? data.detail.map((item: { msg: string }) => item.msg).join('；') : data?.detail
    throw new APIError(data?.error?.message || detail || data?.last_error || ('请求失败 · HTTP ' + response.status), response.status)
  }
  if (data === null) throw new Error('服务返回了无效数据')
  return data
}

export const put = <T,>(path: string, data: unknown) => api<T>(path, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})

const fullNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 })
export const number = (value: number) => fullNumber.format(value)
export const compact = (value: number) => new Intl.NumberFormat('en-US', {
  notation: 'compact', maximumFractionDigits: 2,
}).format(value)
export const quantity = (value: number, short = false) =>
  value >= 1000 ? (short ? compact(value) + ' (' + number(value) + ')' : number(value) + ' (' + compact(value) + ')') : number(value)
export const dollars = (value: number, precision = 2) => '$' + value.toFixed(precision)
export const message = (error: unknown) => error instanceof Error ? error.message : '操作失败'
