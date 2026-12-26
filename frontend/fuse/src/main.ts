import { createApp } from 'vue'
import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import * as Sentry from '@sentry/electron/renderer'
import './style.css'
import App from './App.vue'
import vTruncateTitle from './directives/vTruncateTitle'
import vMarkdownMedia from './directives/vMarkdownMedia'
import { vTip } from './directives/vTip'
import { vFtue } from './directives/vFtue'

if (import.meta.env.VITE_SENTRY_DSN) {
    Sentry.init({ dsn: import.meta.env.VITE_SENTRY_DSN as string })
}

const app = createApp(App)

const pinia = createPinia()
pinia.use(piniaPluginPersistedstate)
app.use(pinia)
app.directive('truncate-title', vTruncateTitle)
app.directive('tip', vTip)
app.directive('ftue', vFtue)
app.directive('markdown-media', vMarkdownMedia)

app.mount('#app')
