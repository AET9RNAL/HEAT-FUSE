import { ref, readonly, watch } from 'vue'
import { useAppStore } from '../stores/app'
import { usePluginsStore } from '../stores/plugins'
import { useAppsStore } from '../stores/apps'
import { useFuseConnection } from './useFuseConnection'
import { eventBus } from '../events/eventBus'
import { logger } from '../utils/logger'

export type FuseState = 'idle' | 'spawning' | 'connecting' | 'running' | 'stopping' | 'error'
// Runtime sub-state reported by the host while running. 'calibrate' means the
// user still needs to lock plugins (Ctrl+L); 'locked' means they're initialized.
export type FuseRuntimeState = 'calibrate' | 'locked' | null

// ── Singleton state ────────────────────────────────────────────────────────

const fuseState = ref<FuseState>('idle')
const fuseError = ref<string | null>(null)
const fusePid = ref<number | null>(null)
const runtimeState = ref<FuseRuntimeState>(null)
// Host shortcuts as the runtime has them bound, overrides included.
const hostHotkeys = ref({ lock: 'ctrl+l', interactive: 'ctrl+i', console: 'ctrl+space' })
// OBS Browser Source URL for the overlay bundle, set once the runtime is up.
const obsUrl = ref<string | null>(null)

let _actionInProgress = false
let _exitHandlerRegistered = false
let _watcherSetUp = false

// ── Helpers ────────────────────────────────────────────────────────────────

function _setState(s: FuseState, err: string | null = null) {
    fuseState.value = s
    fuseError.value = err
}

function _errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e)
}

/**
 * Sends one App setting to the runtime. A failed push leaves the runtime on the old value until
 * the next change, so the failure goes to the log. send() resolves with a JSON-RPC error object
 * and rejects only when the socket is closed or the call times out, so check both.
 */
function _push(method: string, params: Record<string, unknown>): void {
    if (fuseState.value !== 'running') return
    const fail = (error: string) => logger.warn(`FUSE: ${method} failed`, { error })
    useFuseConnection().send(method, params).then(
        (resp) => {
            const err = resp['error'] as { message?: string } | undefined
            if (err) fail(err.message ?? JSON.stringify(err))
        },
        (e: unknown) => fail(_errorText(e)),
    )
}

/** The runtime relays the master level to the stage window; it holds no copy between launches. */
function _sendAudioMaster() {
    const appStore = useAppStore()
    _push('audio.setMaster', { volume: appStore.audioVolume / 100, muted: appStore.audioMuted })
}

/** Same for the stage's performance widget: sent on connect and on every change. */
function _sendStageSettings() {
    _push('stage.setPerfWidget', { enabled: useAppStore().stagePerfWidget })
}

/** Developer mode: the runtime keeps no copy between launches, so it gets the settings on connect and on change. */
function _sendDevMode() {
    const appStore = useAppStore()
    _push('dev.setMode', {
        overlayReload: appStore.devOverlayReload,
        sourceDir: appStore.devSourceDir,
        pluginReload: appStore.devPluginReload,
    })
}

const STAGE_TOUR_ID = 'stage-intro'

/** The App keeps "seen" for the stage tour. The runtime relays the request to the stage window. */
function _sendStageTour() {
    _push('stage.setTour', { show: !useAppStore().ftueSeen.includes(STAGE_TOUR_ID) })
}

function _markStageTourSeen() {
    const appStore = useAppStore()
    if (!appStore.ftueSeen.includes(STAGE_TOUR_ID)) appStore.ftueSeen = [...appStore.ftueSeen, STAGE_TOUR_ID]
}

/** The stage shows its tour at the next calibration, or at once if it is calibrating now. */
function replayStageTour() {
    const appStore = useAppStore()
    appStore.ftueSeen = appStore.ftueSeen.filter((id) => id !== STAGE_TOUR_ID)
}

/** Plugins read the App's language through the runtime's `language` service. */
function _sendAppLanguage() {
    _push('app.setLanguage', { language: useAppStore().appLanguage })
}

/**
 * The game's debugger port and the state of coldwar.project. Plugins read this
 * through the runtime's `game_config` service
 */
function _sendGameConfig() {
    const appStore = useAppStore()
    _push('app.setGameConfig', {
        port: appStore.cdpPort,
        enabled: appStore.gameConfigEnabled === true,
        valid: appStore.gameConfigValid,
        gameRunning: appStore.gameRunning,
        dirs: { ...appStore.gameDirPaths },
    })
}

// ── Start / stop ───────────────────────────────────────────────────────────

async function startFuse(): Promise<boolean> {
    if (_actionInProgress || fuseState.value === 'running') return false
    _actionInProgress = true

    try {
        runtimeState.value = null
        _setState('spawning')
        eventBus.emit('agent:spawning')
        logger.info('FUSE: spawning process')

        await useAppStore().refreshGameConfig()
        const result = await window.fuseAPI.spawn({
            autoLock: useAppStore().autoLockOverlays,
            stageTour: !useAppStore().ftueSeen.includes(STAGE_TOUR_ID),
            language: useAppStore().appLanguage,
            cdpPort: useAppStore().cdpPort,
            gameDirs: { ...useAppStore().gameDirPaths },
        })

        if (!result.success || !result.port || !result.connectionToken) {
            const msg = result.error ?? 'spawn failed'
            _setState('error', msg)
            eventBus.emit('agent:spawn_failed', { error: msg })
            logger.error('FUSE: spawn failed', { error: msg })
            return false
        }

        fusePid.value = result.pid ?? null
        // Taken from the spawn result rather than the 'fuse:obs-url' event: main
        // emits that before spawn() resolves, so a first launch would miss it.
        obsUrl.value = result.obsUrl ?? null
        eventBus.emit('agent:started', { pid: result.pid ?? 0, port: result.port })

        _setState('connecting')
        eventBus.emit('agent:connecting')

        const { connect, onNotification } = useFuseConnection()

        onNotification((msg) => {
            const pluginsStore = usePluginsStore()
            const type = msg['type'] as string
            if (type === 'plugin:registered') {
                pluginsStore.upsert(msg as Parameters<typeof pluginsStore.upsert>[0])
            } else if (type === 'plugin:deregistered') {
                pluginsStore.remove(msg['plugin_id'] as string)
            } else if (type === 'plugin:status_changed') {
                pluginsStore.setStatus(msg['plugin_id'] as string, msg['status'] as Parameters<typeof pluginsStore.setStatus>[1])
            } else if (type === 'plugin:overrides') {
                pluginsStore.setOverrides(msg['plugin_id'] as string, msg['overrides'] as Parameters<typeof pluginsStore.setOverrides>[1])
            } else if (type === 'plugin:permissions') {
                pluginsStore.setPermissions(msg['plugin_id'] as string, msg['permissions'] as Parameters<typeof pluginsStore.setPermissions>[1])
            } else if (type === 'config:value_changed') {
                pluginsStore.updateConfigValue(msg['plugin_id'] as string, msg['key'] as string, msg['value'])
            } else if (type === 'hotkey:rebound') {
                pluginsStore.updateHotkey(msg['plugin_id'] as string, msg['action'] as string, msg['combo'] as string)
            } else if (type === 'host:state_changed') {
                const state = msg['state'] as string
                runtimeState.value = state === 'locked' ? 'locked' : state === 'calibrate' ? 'calibrate' : null
            } else if (type === 'stage:tour_done') {
                _markStageTourSeen()
            } else if (type === 'host:hotkeys') {
                hostHotkeys.value = {
                    lock: typeof msg['lock'] === 'string' ? msg['lock'] : hostHotkeys.value.lock,
                    interactive: typeof msg['interactive'] === 'string' ? msg['interactive'] : hostHotkeys.value.interactive,
                    console: typeof msg['console'] === 'string' ? msg['console'] : hostHotkeys.value.console,
                }
            } else if (type === 'app:list') {
                useAppsStore().setList(msg['apps'])
            } else if (type === 'launcher:settings') {
                useAppsStore().setLauncher(msg)
            } else if (type === 'app:open_settings') {
                // "Open Command Settings" in the stage console: the config window of the app's plugin.
                const pluginId = typeof msg['pluginId'] === 'string' ? msg['pluginId'] : String(msg['appKey'] ?? '').split(':')[0]
                if (pluginId) eventBus.emit('plugin-config:open', { plugin_id: pluginId })
                void window.appAPI?.showWindow?.()
            }
        })

        let connectResult: { version?: string }
        try {
            connectResult = await connect(result.port, result.connectionToken)
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : 'connect failed'
            _setState('error', msg)
            eventBus.emit('agent:connect_failed', { error: msg })
            logger.error('FUSE: connect failed', { error: msg })
            return false
        }

        if (connectResult.version) useAppStore().backendVersion = connectResult.version

        _setState('running')
        // The App connects after the runtime hydrated its plugins, so it asks for the apps once.
        useAppsStore().refresh().catch((e: unknown) => logger.warn('FUSE: app.list failed', { error: _errorText(e) }))
        _sendAudioMaster()
        _sendStageSettings()
        _sendStageTour()
        _sendAppLanguage()
        _sendGameConfig()
        _sendDevMode()
        eventBus.emit('agent:connected')
        logger.info('FUSE: connected', { port: result.port })

        if (!_exitHandlerRegistered) {
            _exitHandlerRegistered = true
            window.fuseAPI.onExited(({ code, signal }) => {
                const { disconnect } = useFuseConnection()
                disconnect()
                fusePid.value = null
                obsUrl.value = null

                usePluginsStore().resetRuntimeStatuses()
                useAppsStore().reset()
                runtimeState.value = null
                if (fuseState.value === 'running') {
                    _setState('idle')
                    eventBus.emit('agent:crashed', { code, signal })
                    const appStore = useAppStore()
                    appStore.enableFuse = false
                }
            })
        }

        return true
    } finally {
        _actionInProgress = false
    }
}

async function stopFuse(): Promise<void> {
    if (_actionInProgress) return
    if (fuseState.value === 'idle') return
    _actionInProgress = true

    try {
        _setState('stopping')
        eventBus.emit('agent:stopping')

        const { disconnect } = useFuseConnection()
        disconnect()

        await window.fuseAPI.kill()
        fusePid.value = null
        obsUrl.value = null
        usePluginsStore().resetRuntimeStatuses()
        useAppsStore().reset()
        runtimeState.value = null
        _setState('idle')
        eventBus.emit('agent:stopped', { code: null, signal: null })
        logger.info('FUSE: stopped')
    } finally {
        _actionInProgress = false
    }
}

/** Resolves when no runtime process runs. */
export function whenFuseStopped(): Promise<void> {
    const stopped = () => fuseState.value === 'idle' || fuseState.value === 'error'
    if (stopped()) return Promise.resolve()
    return new Promise((resolve) => {
        const off = watch(fuseState, () => {
            if (!stopped()) return
            off()
            resolve()
        })
    })
}

// ── Composable ─────────────────────────────────────────────────────────────

export function useFuseControl() {
    if (!_watcherSetUp) {
        _watcherSetUp = true
        const appStore = useAppStore()

        // Registered before the enableFuse watcher below, which may launch FUSE
        // immediately (startWithGame), so no update can slip past.
        window.fuseAPI.onObsUrl?.((url) => { obsUrl.value = url })

        window.gameProcessAPI?.onProcessDetected(() => {
            appStore.gameRunning = true
            _sendGameConfig()
            if (appStore.startWithGame) appStore.enableFuse = true
        })
        window.gameProcessAPI?.onProcessLost(() => {
            appStore.gameRunning = false
            _sendGameConfig()
            if (appStore.startWithGame) appStore.enableFuse = false
        })
        window.gameProcessAPI?.onFocusChanged((inFocus: boolean) => {
            if (!appStore.hideOnFocusLoss) return
            _push('overlay.setVisible', { visible: inFocus })
        })

        // Disabling focus-hiding stops the watcher, which would otherwise leave
        // overlays stuck hidden f the game
        // wasn't focused. Restore visibility when the feature is turned off.
        watch(() => appStore.hideOnFocusLoss, (enabled) => {
            if (enabled) return
            _push('overlay.setVisible', { visible: true })
        })

        watch(() => [appStore.audioVolume, appStore.audioMuted], _sendAudioMaster)
        watch(() => appStore.stagePerfWidget, _sendStageSettings)
        watch(() => appStore.ftueSeen.includes(STAGE_TOUR_ID), _sendStageTour)
        watch(() => appStore.appLanguage, _sendAppLanguage)
        watch(() => [appStore.devOverlayReload, appStore.devSourceDir, appStore.devPluginReload], _sendDevMode)
        watch(() => [appStore.cdpPort, appStore.gameConfigEnabled, appStore.gameConfigPort, appStore.gameDirPaths], _sendGameConfig)

        watch(() => appStore.enableFuse, async (enabled) => {
            if (enabled) {
                const ok = await startFuse()
                if (!ok) appStore.enableFuse = false
                // A stop during the launch found the launch in progress and did nothing.
                else if (!appStore.enableFuse) await stopFuse()
            } else {
                await stopFuse()
            }
        }, { immediate: true })
    }

    return {
        fuseState: readonly(fuseState),
        fuseError: readonly(fuseError),
        fusePid: readonly(fusePid),
        runtimeState: readonly(runtimeState),
        hostHotkeys: readonly(hostHotkeys),
        obsUrl: readonly(obsUrl),
        startFuse,
        stopFuse,
        replayStageTour,
    }
}
