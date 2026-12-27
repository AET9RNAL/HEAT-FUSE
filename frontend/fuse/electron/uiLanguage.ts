import type { WebContents } from 'electron'
import { handleIpc, onIpc } from './ipcGuard'

export interface TrayLabels {
  show: string
  quit: string
}

interface UiLanguageEnv {
  stage: () => WebContents | null
  consent: () => WebContents | null
  onTrayLabels: (labels: TrayLabels) => void
}

let language = 'en'

/**
 * The App owns the language, and only the App has the setting. Main keeps a copy, because the stage page and the
 * consent view open later than the App window and cannot read the App store.
 * The App also sends the tray labels, because main has no catalogs.
 */
export function initUiLanguage(env: UiLanguageEnv): void {
  onIpc('app:set-language', (_e, next: unknown, labels: unknown) => {
    if (typeof next !== 'string' || !next) return
    language = next
    env.stage()?.send('stage:language-changed', language)
    env.consent()?.send('consent:language-changed', language)
    const { show, quit } = (labels ?? {}) as Partial<TrayLabels>
    if (typeof show === 'string' && typeof quit === 'string') env.onTrayLabels({ show, quit })
  })

  handleIpc('stage:language', () => language)
  handleIpc('consent:language', () => language)
}
