<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import eSetting, { type SettingStatus } from '../ui/eSetting.vue'
import eKeybind from '../inputs/eKeybind.vue'
import eNumberField from '../inputs/eNumberField.vue'
import eSelect, { type SelectOption } from '../inputs/eSelect.vue'
import StageSlider from '../../overlay/inspector/controls/StageSlider.vue'
import { useAppsStore, type TaskbarEdge } from '../../stores/apps'
import { useFuseControl } from '../../composables/useFuseControl'
import { useFuseConnection } from '../../composables/useFuseConnection'
import type { SystemState } from '../inputs/eButton.vue'
import type { eSwitchOption } from '../inputs/eSwitch.vue'
import { useAppStore, type AppLanguage } from '../../stores/app'
import { eventBus } from '../../events/eventBus'
import { useI18n } from '../../composables/useI18n'
import { useGamePathTip } from '../../composables/useGamePathTip'
import { useSettingAttention } from '../../composables/useSettingAttention'
import { logger } from '../../utils/logger'

const store = useAppStore()
const { t } = useI18n()

interface FuseHotkey {
    /** The id of the hotkey in the host config, so it is not translated. */
    action: string
    label: string
    description: string
    defaultCombo: string
}

const FUSE_HOTKEYS = computed<FuseHotkey[]>(() => [
    { action: 'Hot-Reload Plugins',    label: t('hotkeys.reload'),      description: t('appsettings.hotkeys.reloadDesc'),      defaultCombo: 'ctrl+r' },
    { action: 'Quit FUSE',             label: t('hotkeys.quit'),        description: t('appsettings.hotkeys.quitDesc'),        defaultCombo: 'ctrl+p' },
    { action: 'Toggle Calibrate/Lock', label: t('hotkeys.calibrate'),   description: t('appsettings.hotkeys.calibrateDesc'),   defaultCombo: 'ctrl+l' },
    { action: 'Toggle Interactive',    label: t('hotkeys.interactive'), description: t('appsettings.hotkeys.interactiveDesc'), defaultCombo: 'ctrl+i' },
])

const hotkeyOverrides = ref<Record<string, string>>({})

function getCombo(action: string): string {
    return hotkeyOverrides.value[action]
        ?? FUSE_HOTKEYS.value.find(h => h.action === action)?.defaultCombo
        ?? ''
}

function setCombo(action: string, combo: string) {
    hotkeyOverrides.value = { ...hotkeyOverrides.value, [action]: combo }
    window.pluginConfigAPI?.writeHotkeyOverride('host', action, combo)
}

onMounted(async () => {
    try {
        const hostConfig = await window.pluginConfigAPI?.readPlugin('host')
        const overrides = (hostConfig?.hotkey_overrides as Record<string, Record<string, string>> | undefined)?.host
        if (overrides) hotkeyOverrides.value = { ...overrides }
    } catch { /* no host config yet */ }
})

// Apps: the runtime holds the taskbar settings, so they change only while FUSE runs.
// The console sets each app's alias, hotkey, favorite and pin.
const appsStore = useAppsStore()
const { fuseState } = useFuseControl()
const fuseRunning = computed(() => fuseState.value === 'running')

const CONSOLE_ACTION = 'Open Console'
const consoleCombo = computed(() => hotkeyOverrides.value[CONSOLE_ACTION] ?? 'ctrl+space')

/** Saved for the next start, and applied now when FUSE runs. */
function setConsoleCombo(combo: string): void {
    setCombo(CONSOLE_ACTION, combo)
    if (!fuseRunning.value) return
    useFuseConnection().rebindHotkey('host', CONSOLE_ACTION, combo).catch((e: unknown) => {
        logger.warn('FUSE: hotkey.rebind failed', { action: CONSOLE_ACTION, error: e instanceof Error ? e.message : String(e) })
    })
}

const edgeOptions = computed<SelectOption[]>(() => [
    { label: t('appsettings.apps.edgeBottom'), value: 'bottom' },
    { label: t('appsettings.apps.edgeTop'), value: 'top' },
    { label: t('appsettings.apps.edgeLeft'), value: 'left' },
    { label: t('appsettings.apps.edgeRight'), value: 'right' },
])

// Toggles Chrome DevTools on the FUSE stage and runtime sidecar's Node inspector
const overlayDevtoolsOpen = ref(false)
watch(overlayDevtoolsOpen, () => {
    window.appAPI?.toggleStageDevtools()
    window.appAPI?.toggleRuntimeDevtools()
})

const platformOptions: eSwitchOption[] = [
    { icon: 'steam', value: 'steam' },
    { icon: 'wgc',   value: 'wgc' },
]

// Each language in its own name, so a user finds theirs whatever the current language is.
const languageOptions: SelectOption[] = [
    { label: 'English', value: 'en' },
    { label: 'Français', value: 'fr' },
    { label: 'Deutsch', value: 'de' },
    { label: 'Español', value: 'es' },
    { label: 'Italiano', value: 'it' },
    { label: 'Português (Brasil)', value: 'br' },
    { label: 'Polski', value: 'pl' },
    { label: 'Русский', value: 'ru' },
    { label: 'Українська', value: 'ua' },
    { label: '日本語', value: 'ja' },
    { label: '简体中文', value: 'zh-cn' },
    { label: '繁體中文', value: 'zh-tw' },
]

const gameDirPath = computed({
    get: () => store.gameDirPaths[store.gamePlatform] ?? '',
    set: (val) => store.setGameDirPath(store.gamePlatform, val),
})

const pathTip = useGamePathTip()

// null = no path, or a file the check could not read.
const debuggerEnabled = computed(() => store.gameConfigEnabled)
const debuggerBtnState = ref<SystemState>('idle')

async function refreshDebuggerState(dir: string, notifyOnInvalid = false) {
    const result = await store.refreshGameConfig(dir)
    if (!result.success && notifyOnInvalid) {
        eventBus.emit('notification', {
            title: t('appsettings.notifications.invalidPathTitle'),
            message: t('appsettings.notifications.invalidPathMessage'),
            type: 'warning',
        })
    }
}

// oldDir === undefined only on the immediate mount run - don't nag about a
// previously-saved path; only notify when the user actively picks a bad folder.
watch(gameDirPath, (dir, oldDir) => {
    store.scanGameDir(dir)
    refreshDebuggerState(dir, oldDir !== undefined)
}, { immediate: true })

// The flag alone is not "applied": an enabled debugger on another port is still unusable
const configApplied = computed(() => store.gameConfigValid)

async function handleDebuggerToggle() {
    const dir = gameDirPath.value
    if (!dir || debuggerBtnState.value !== 'idle') return
    debuggerBtnState.value = 'processing'
    const result = configApplied.value
        ? await store.disableDebugger(dir)
        : await store.enableDebugger(dir)
    await store.refreshGameConfig(dir)
    if (result.success) {
        debuggerBtnState.value = 'success'
        eventBus.emit('notification', {
            title: t('appsettings.notifications.gameConfigChangedTitle'),
            message: t('appsettings.notifications.gameConfigChangedMessage'),
            type: 'success',
        })
    } else {
        debuggerBtnState.value = 'error'
    }
    setTimeout(() => { debuggerBtnState.value = 'idle' }, 2000)
}

// The port setting only takes effect once the file carries it.
async function handlePortChange(port: number) {
    store.cdpPort = port
    const dir = gameDirPath.value
    if (!dir || store.gameConfigEnabled !== true) return
    await store.applyDebuggerPort(dir)
    await store.refreshGameConfig(dir)
}

// Something elsewhere was blocked by a setting, replay animation
const attention = ref<Record<string, number>>({})
const { pending: pendingAttention, clear: clearAttention } = useSettingAttention()

watch(pendingAttention, (requests) => {
    const ids = Object.keys(requests)
    if (!ids.length) return
    const next = { ...attention.value }
    for (const id of ids) next[id] = (next[id] ?? 0) + 1
    attention.value = next
    clearAttention()
}, { immediate: true })

// Corner notch states for the core row
const gameDirStatus = computed<SettingStatus>(() => {
    if (!gameDirPath.value) return 'warning'          
    if (debuggerEnabled.value === null) return 'error'
    return 'success'
})

// Anything depending on the config being applied is blocked until it is.
// An enabled debugger on another port is not configured either.
const gameConfigStatus = computed<SettingStatus>(() => {
    if (!gameDirPath.value) return 'warning'
    if (debuggerEnabled.value === null) return 'warning'
    if (!debuggerEnabled.value) return 'error'
    return store.gameConfigValid ? 'success' : 'error'
})

const portStatus = computed<SettingStatus>(() => {
    if (!gameDirPath.value || debuggerEnabled.value === null) return 'none'
    return store.gameConfigValid ? 'success' : 'warning'
})

const portDescription = computed(() =>
    store.gameConfigValid || debuggerEnabled.value !== true
        ? t('appsettings.advanced.cdpPortDesc')
        : t('appsettings.advanced.cdpPortMismatch', { port: String(store.gameConfigPort ?? '-') }),
)

</script>

<template>
    <div class="app-settings">
        <div class="settings-stack">

            <!-- Core Functionality -->
            <section v-ftue="'settings-core'" class="panel panel-core">
                <h2 class="panel-title">{{ t('appsettings.core.title') }}</h2>
                <div class="core-row">
                    <eSetting
                        v-ftue="'settings-platform'"
                        class="core-item"
                        icon="platform"
                        :label="t('appsettings.core.platform')"
                        :description="t('appsettings.core.platformDesc')"
                        type="switch"
                        :options="platformOptions"
                        :value="store.gamePlatform"
                        @update:value="store.gamePlatform = $event as 'steam' | 'wgc'"
                    />
                    <eSetting
                        v-ftue="'settings-gamedir'"
                        class="core-item"
                        icon="folder"
                        :label="t('appsettings.core.gameDir')"
                        :description="t('appsettings.core.gameDirDesc')"
                        type="dir"
                        :status="gameDirStatus"
                        :attention="attention.gameDir"
                        :value="gameDirPath"
                        :tip="pathTip"
                        @update:value="gameDirPath = $event as string"
                    />
                    <eSetting
                        v-ftue="'settings-config'"
                        class="core-item"
                        icon="settings"
                        :label="t('appsettings.core.gameConfig')"
                        :description="t('appsettings.core.gameConfigDesc')"
                        type="toggle"
                        :status="gameConfigStatus"
                        :attention="attention.gameConfig"
                        :value="configApplied"
                        :disabled="debuggerEnabled === null || !gameDirPath || debuggerBtnState !== 'idle'"
                        @update:value="handleDebuggerToggle"
                    />
                </div>
            </section>

            <!-- General | Quality of Life + Privacy -->
            <div class="columns">
                <section class="panel column">
                    <h2 class="panel-title">{{ t('appsettings.sections.general') }}</h2>
                    <div class="options">
                        <eSetting
                            icon="launch"
                            modelValue="secondary"
                            :label="t('appsettings.general.launchAtStartup')"
                            :value="store.autostart"
                            @update:value="store.autostart = $event as boolean"
                        />
                        <eSetting
                            icon="minimizeWindow"
                            modelValue="secondary"
                            :label="t('appsettings.general.closeMinimizes')"
                            :value="store.minimizeToTrayOnClose"
                            @update:value="store.minimizeToTrayOnClose = $event as boolean"
                        />
                        <eSetting
                            icon="minimized"
                            modelValue="secondary"
                            :label="t('appsettings.general.startMinimized')"
                            :value="store.minimizeToTray"
                            @update:value="store.minimizeToTray = $event as boolean"
                        />
                        <eSetting
                            icon="download"
                            modelValue="secondary"
                            :label="t('appsettings.general.checkUpdates')"
                            :value="store.checkUpdatesOnStartup"
                            @update:value="store.checkUpdatesOnStartup = $event as boolean"
                        />
                        <eSetting
                            icon="discord"
                            modelValue="secondary"
                            :label="t('appsettings.general.discordRpc')"
                            :value="store.discordRpc"
                            @update:value="store.discordRpc = $event as boolean"
                        />
                        <eSetting
                            icon="file"
                            modelValue="secondary"
                            :label="t('appsettings.general.fileAssoc')"
                            :value="store.fileAssoc"
                            @update:value="store.fileAssoc = $event as boolean"
                        />
                    </div>
                </section>

                <div class="column column-stack">
                    <section class="panel">
                        <h2 class="panel-title">{{ t('appsettings.sections.qol') }}</h2>
                        <div class="options">
                            <eSetting
                                icon="play"
                                modelValue="secondary"
                                :label="t('appsettings.qol.startWithGame')"
                                :value="store.startWithGame"
                                @update:value="store.startWithGame = $event as boolean"
                            />
                            <eSetting
                                icon="hide"
                                modelValue="secondary"
                                :label="t('appsettings.qol.hideOnFocusLoss')"
                                :value="store.hideOnFocusLoss"
                                @update:value="store.hideOnFocusLoss = $event as boolean"
                            />
                            <eSetting
                                icon="cpu"
                                modelValue="secondary"
                                :label="t('appsettings.qol.stagePerfWidget')"
                                :value="store.stagePerfWidget"
                                @update:value="store.stagePerfWidget = $event as boolean"
                            />
                        </div>
                    </section>

                    <section class="panel">
                        <h2 class="panel-title">{{ t('appsettings.sections.privacy') }}</h2>
                        <div class="options">
                            <eSetting
                                icon="improvement"
                                modelValue="secondary"
                                :label="t('appsettings.privacy.analyticsConsent')"
                                :value="store.analyticsConsent"
                                @update:value="store.analyticsConsent = $event as boolean"
                            />
                            <eSetting
                                icon="bug"
                                modelValue="secondary"
                                :label="t('appsettings.privacy.diagnosticsConsent')"
                                :value="store.diagnosticsConsent"
                                @update:value="store.diagnosticsConsent = $event as boolean"
                            />
                        </div>
                    </section>
                </div>
            </div>

            <!-- Language: the App's own text, and the language plugins read from FUSE -->
            <section class="panel">
                <h2 class="panel-title">{{ t('appsettings.sections.language') }}</h2>
                <div class="options">
                    <eSetting
                        icon="language"
                        :label="t('appsettings.language.label')"
                        :description="t('appsettings.language.desc')"
                    >
                        <template #control>
                            <eSelect
                                class="language-select"
                                :model-value="store.appLanguage"
                                :options="languageOptions"
                                @update:model-value="store.appLanguage = $event as AppLanguage"
                            />
                        </template>
                    </eSetting>
                </div>
            </section>

            <!-- Keybinds -->
            <section v-ftue="'settings-keybinds'" class="panel">
                <h2 class="panel-title">{{ t('appsettings.sections.keybinds') }}</h2>
                <div class="options">
                    <eKeybind
                        v-for="hk in FUSE_HOTKEYS"
                        :key="hk.action"
                        :label="hk.label"
                        :description="hk.description"
                        :model-value="getCombo(hk.action)"
                        :reset-value="hk.defaultCombo"
                        @update:model-value="setCombo(hk.action, $event)"
                    />
                </div>
            </section>

            <!-- Apps -->
            <section class="panel">
                <h2 class="panel-title">{{ t('appsettings.sections.apps') }}</h2>
                <div class="options">
                    <eSetting
                        icon="monitor"
                        :label="t('appsettings.apps.edge')"
                        :description="t('appsettings.apps.edgeDesc')"
                        :disabled="!fuseRunning"
                    >
                        <template #control>
                            <eSelect
                                class="edge-select"
                                :model-value="appsStore.launcher.edge"
                                :options="edgeOptions"
                                @update:model-value="appsStore.saveLauncher({ edge: $event as TaskbarEdge })"
                            />
                        </template>
                    </eSetting>
                    <eSetting
                        icon="hide"
                        modelValue="secondary"
                        :label="t('appsettings.apps.autoHide')"
                        :description="t('appsettings.apps.autoHideDesc')"
                        :value="appsStore.launcher.hidden"
                        :disabled="!fuseRunning"
                        @update:value="appsStore.saveLauncher({ hidden: $event as boolean })"
                    />
                    <eKeybind
                        :label="CONSOLE_ACTION"
                        :description="t('appsettings.hotkeys.consoleDesc')"
                        :model-value="consoleCombo"
                        reset-value="ctrl+space"
                        @update:model-value="setConsoleCombo"
                    />
                    <p v-if="!fuseRunning" class="apps-note">{{ t('appsettings.apps.offline') }}</p>
                </div>
            </section>

            <!-- Audio: master level for plugin sounds on the stage window; plugins set their own under it -->
            <section class="panel">
                <h2 class="panel-title">{{ t('appsettings.sections.audio') }}</h2>
                <div class="options">
                    <eSetting
                        icon="sound"
                        modelValue="secondary"
                        :label="t('appsettings.audio.volume')"
                        :disabled="store.audioMuted"
                    >
                        <template #control>
                            <StageSlider
                                class="audio-volume"
                                :model-value="store.audioVolume"
                                :min="0"
                                :max="100"
                                :step="1"
                                unit="%"
                                :default="80"
                                @live="store.audioVolume = $event"
                                @commit="store.audioVolume = $event"
                            />
                        </template>
                    </eSetting>
                    <eSetting
                        icon="hide"
                        modelValue="secondary"
                        :label="t('appsettings.audio.muted')"
                        :value="store.audioMuted"
                        @update:value="store.audioMuted = $event as boolean"
                    />
                </div>
            </section>

            <!-- Advanced: the game's debugger port, which every plugin reads from the runtime -->
            <section class="panel">
                <h2 class="panel-title">{{ t('appsettings.sections.advanced') }}</h2>
                <div class="options">
                    <eSetting
                        icon="console"
                        modelValue="secondary"
                        :label="t('appsettings.advanced.cdpPort')"
                        :description="portDescription"
                        :status="portStatus"
                        :attention="attention.cdpPort"
                    >
                        <template #control>
                            <eNumberField
                                class="cdp-port"
                                label=""
                                :model-value="store.cdpPort"
                                :min="1024"
                                :max="65535"
                                :step="1"
                                :disabled="debuggerBtnState !== 'idle'"
                                @update:model-value="handlePortChange"
                            />
                        </template>
                    </eSetting>
                </div>
            </section>

            <!-- Developer: overlay live reload and plugin reload are separate, so an author can use one alone -->
            <section class="panel">
                <h2 class="panel-title">{{ t('appsettings.developer.title') }}</h2>
                <div class="options">
                    <eSetting
                        icon="overlay"
                        modelValue="secondary"
                        :label="t('appsettings.developer.overlayReload')"
                        :description="t('appsettings.developer.overlayReloadDesc')"
                        :value="store.devOverlayReload"
                        @update:value="store.devOverlayReload = $event as boolean"
                    />
                    <eSetting
                        icon="folder"
                        :label="t('appsettings.developer.sourceDir')"
                        :description="t('appsettings.developer.sourceDirDesc')"
                        type="dir"
                        :disabled="!store.devOverlayReload"
                        :value="store.devSourceDir"
                        @update:value="store.devSourceDir = $event as string"
                    />
                    <eSetting
                        icon="reload"
                        modelValue="secondary"
                        :label="t('appsettings.developer.pluginReload')"
                        :description="t('appsettings.developer.pluginReloadDesc')"
                        :value="store.devPluginReload"
                        @update:value="store.devPluginReload = $event as boolean"
                    />
                    <eSetting
                        icon="console"
                        modelValue="secondary"
                        :label="t('appsettings.developer.overlayDevtools')"
                        :value="overlayDevtoolsOpen"
                        @update:value="overlayDevtoolsOpen = $event as boolean"
                    />
                </div>
            </section>

        </div>

    </div>
</template>

<style scoped>
.audio-volume {
    width: 160px;
}

.language-select {
    width: 160px;
}

.edge-select {
    width: 160px;
}

.apps-note {
    margin: 0;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
}

.cdp-port {
    width: 96px;
}

.app-settings {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding: var(--space-4);
    overflow-y: auto;
}

.settings-stack {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
}

.panel {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: var(--space-3);
    box-sizing: border-box;
    background: var(--black-2-a);
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
}

.panel-core {
    padding-bottom: var(--space-5);
}

.panel-title {
    margin: 0;
    font-family: var(--font-primary);
    font-size: var(--main-font-size-2);
    font-weight: var(--font-weight-2);
    color: var(--text-muted);
    line-height: 1;
    user-select: none;
    -webkit-user-select: none;
}

/* 8px gap either side of an 8px spacer in the design */
.core-row {
    display: flex;
    align-items: stretch;
    gap: 24px;
}

.core-item {
    flex: 1;
    min-width: 0;
}

.columns {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
}

.column {
    flex: 1;
    min-width: 0;
}

.column-stack {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
}

.options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
}

</style>
