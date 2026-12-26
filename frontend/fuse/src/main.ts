import { createApp } from 'vue'
import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import './style.css'
import App from './App.vue'
import vTruncateTitle from './directives/vTruncateTitle'
import vMarkdownMedia from './directives/vMarkdownMedia'
import { vTip } from './directives/vTip'
import { vFtue } from './directives/vFtue'

const app = createApp(App)

const pinia = createPinia()
pinia.use(piniaPluginPersistedstate)
app.use(pinia)
app.directive('truncate-title', vTruncateTitle)
app.directive('tip', vTip)
app.directive('ftue', vFtue)
app.directive('markdown-media', vMarkdownMedia)

app.mount('#app')
