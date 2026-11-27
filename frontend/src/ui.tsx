import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'

export function PageHeader({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <header className="page-header">
    <div><h1>{title}</h1><p>{description}</p></div>
    {actions && <div className="actions">{actions}</div>}
  </header>
}

export function SectionHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="section-header">
    <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
    {actions && <div className="actions">{actions}</div>}
  </header>
}

export function Badge({ children, tone = '', dot = false }: { children: ReactNode; tone?: string; dot?: boolean }) {
  return <span className={'badge ' + tone}>{dot && <i className="dot" />}{children}</span>
}

export function Notice({ children, tone = 'bad' }: { children: ReactNode; tone?: string }) {
  return <div className={'notice ' + tone} role={tone === 'bad' ? 'alert' : 'status'}>{children}</div>
}

export function Sheet({ title, description, onClose, children }: {
  title: string; description: string; onClose: () => void; children: ReactNode
}) {
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className="sheet">
        <Dialog.Close className="icon-button dialog-close" aria-label="关闭"><X /></Dialog.Close>
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Description>{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
