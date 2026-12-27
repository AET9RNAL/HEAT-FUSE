/// <reference types="vite-plugin-electron/electron-env" />

declare namespace NodeJS {
  interface ProcessEnv {
    /**
     * The built directory structure
     *
     * ```tree
     * ├─┬─┬ dist
     * │ │ └── index.html
     * │ │
     * │ ├─┬ dist-electron
     * │ │ ├── main.js
     * │ │ └── preload.js
     * │
     * ```
     */
    APP_ROOT: string
    /** /dist/ or /public/ */
    VITE_PUBLIC: string
  }
}

/** What coldwar.project says. `port` is null when the file carries no port key. */
interface GameConfigRead {
  success: boolean
  enabled?: boolean
  port?: number | null
  error?: string
}

/** Every display in stage page px, and the stage window's top-left corner in overlay coordinates. */
interface StageLayout {
  displays: Array<{
    id: string
    /** 1-based, the same numbers as the OBS display picker. */
    index: number
    name: string
    x: number
    y: number
    w: number
    h: number
    primary: boolean
    /** The user picked it for the stage. */
    selected: boolean
    /** The stage window covers all of it. */
    inStage: boolean
  }>
  offset: { x: number; y: number }
}

/** What FUSE holds in the game files, from the ledger of Electron main. */
interface HeldGameChanges {
  /** `presets` lists plugin/preset for each preset in the FUSE pack. */
  pack: { file: string; presets: string[] } | null
  files: Array<{ file: string; entry: string | null; edits: number; plugins: string[] }>
  /** True while the changes wait for the game to close. */
  waiting: boolean
  error?: string
}

/** A display picked for the stage, saved on this PC. Bounds are in device units. */
interface SavedStageDisplay {
  id: string
  label: string
  bounds: { x: number; y: number; width: number; height: number }
}

// Used in Renderer process, expose in `preload.ts`
interface Window {
  /** Stage window only. */
  stageAPI?: {
    setIgnore: (ignore: boolean) => void
    setFocusable: (focusable: boolean) => void
    takeFocus: () => void
    releaseFocus: (keepFocusable?: boolean) => void
    connection: () => Promise<{ port: number; token: string } | null>
    layout: () => Promise<StageLayout | null>
    onLayout: (cb: (layout: StageLayout) => void) => void
    selectDisplays: (ids: string[]) => Promise<boolean>
    language: () => Promise<string>
    onLanguage: (cb: (language: string) => void) => void
  }
  /** App window only: the displays the stage covers, saved on this PC. */
  stageDisplaysAPI?: {
    set: (list: SavedStageDisplay[]) => Promise<void>
    onChanged: (cb: (list: SavedStageDisplay[]) => void) => void
  }
  /** Consent view only. */
  consentAPI?: {
    onRequest: (cb: (request: unknown) => void) => void
    decide: (requestId: string, grants: Record<string, boolean>) => Promise<void>
    closed: (requestId: string) => void
    cardRect: (rect: { x: number; y: number; width: number; height: number } | null) => void
    language: () => Promise<string>
    onLanguage: (cb: (language: string) => void) => void
  }
  splashAPI?: {
    done: () => void
  }
  safeStorageAPI: {
    isAvailable: () => Promise<boolean>
    encrypt: (value: string) => Promise<{ type: 'Buffer'; data: number[] }>
    decrypt: (buf: { type: 'Buffer'; data: number[] }) => Promise<string>
  }
  appAPI: {
    /** Language tags in the user's order of preference, such as "de-DE". */
    systemLanguages: string[]
    setLanguage: (language: string, tray: { show: string; quit: string }) => void
    onSuspended: (cb: () => void) => void
    onResumed: (cb: () => void) => void
    setAutostart: (value: boolean) => Promise<void>
    setMinimizeToTrayOnStart: (value: boolean) => Promise<void>
    applyMinimizeToTrayOnStart: () => Promise<void>
    setMinimizeToTrayOnClose: (value: boolean) => Promise<void>
    openBackendDir: () => Promise<string>
    closeWindow: () => Promise<void>
    minimizeWindow: () => Promise<void>
    maximizeWindow: () => Promise<void>
    showWindow: () => Promise<void>
    toggleStageDevtools: () => void
    toggleRuntimeDevtools: () => void
    onDeepLink: (cb: (route: string, params: Record<string, string>) => void) => void
  }
  pluginsAPI: {
    scan: () => Promise<Array<{
      plugin_id: string
      name: string
      version: string
      description: string
      author?: string
      status: 'pending'
      configSchema: unknown[]
      configValues: Record<string, unknown>
      hotkeys: unknown[]
      /** False for an override-only plugin, which has no manifest `entry`. */
      hasRuntime: boolean
      /** The manifest presets and groups. `active` is null and there are no picks: only the runtime knows the state. */
      overrides: {
        presets: Array<{
          id: string; name: string; preview: string | null; problem: string | null
          kind: 'hangar' | 'world' | 'prefab' | null; isDefault: boolean; group: string
        }>
        groups: Array<{ id: string; name: string }>
        active: null
        picks: []
        blocked: Record<string, string>
      } | null
      /** The manifest game_versions and min_host_version. */
      gameVersions: string[]
      minHostVersion: string | null
      /** The ids of the required dependencies. */
      dependencies: string[]
      filePath: string
      checksum: string
    }>>
    showFile: (filePath: string) => Promise<void>
    deleteFile: (filePath: string) => Promise<{ success: boolean; error?: string }>
    /** A preview image inside a package, as a data URL, or null. */
    readPreview: (filePath: string, relPath: string) => Promise<string | null>
  }
  overridesAPI: {
    held: () => Promise<HeldGameChanges>
    removeAll: () => Promise<{ success: boolean; waiting?: boolean; error?: string }>
    onHeldChanged: (cb: (held: HeldGameChanges) => void) => () => void
  }
  registryAPI: {
    pathForFile: (file: File) => string
    pickFile: (kind: 'package' | 'image') => Promise<string | null>
    inspectPackage: (filePath: string) => Promise<{
      success: boolean; error?: string
      filePath?: string; fileName?: string; size?: number; sha256?: string
      manifest?: Record<string, unknown> | null; problem?: string | null
    }>
    inspectImage: (filePath: string, kind: 'icon' | 'avatar') => Promise<{
      success: boolean; error?: string
      filePath?: string; size?: number; type?: string; width?: number; height?: number
      preview?: string; problem?: string | null
    }>
    upload: (req: {
      token: string; filePath: string; kind: 'package' | 'image'
      mode: 'single' | 'multipart'; url?: string; headers?: Record<string, string>
      partSize?: number; parts?: { n: number; url: string; size: number }[]
    }) => Promise<{ success: boolean; error?: string; parts?: { n: number; etag: string }[] }>
    install: (req: {
      token: string; url: string; sha256: string; size: number; fileName: string; replace?: string[]
    }) => Promise<{ success: boolean; error?: string; filePath?: string }>
    onUploadProgress: (cb: (p: { token: string; sent: number; total: number }) => void) => () => void
    onInstallProgress: (cb: (p: { token: string; received: number; total: number }) => void) => () => void
  }
  pluginConfigAPI: {
    readPlugin: (pluginId: string) => Promise<Record<string, unknown>>
    writeHotkeyOverride: (pluginId: string, action: string, combo: string) => Promise<{ success: boolean; error?: string }>
  }
  dialogAPI: {
    selectDir: () => Promise<string | null>
  }
  configAPI: {
    readHost: () => Promise<{ disabled_plugins: string[]; enabled_plugins: string[] | null }>
    setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<{ success: boolean; error?: string }>
    onHostChanged: (cb: (cfg: { disabled_plugins: string[] }) => void) => void
    offHostChanged: () => void
  }
  updateAPI: {
    check: () => Promise<{ success: boolean; updateInfo?: unknown; error?: string }>
    download: () => Promise<{ success: boolean; error?: string }>
    install: () => Promise<{ success: boolean }>
    getReleaseNotes: (version: string, opts?: { refresh?: boolean }) => Promise<{
      success: boolean
      error?: string
      entry?: { version: string; notes: string; releaseDate?: string; url?: string } | null
    }>
    onChecking: (cb: () => void) => void
    onAvailable: (cb: (info: { version: string; releaseNotes: string; releaseDate: string }) => void) => void
    onNotAvailable: (cb: (info: { version: string }) => void) => void
    onProgress: (cb: (p: { percent: number; bytesPerSecond: number; transferred: number; total: number }) => void) => void
    onDownloaded: (cb: (info: { version: string; releaseDate: string }) => void) => void
    onError: (cb: (err: { message: string }) => void) => void
    offAll: () => void
  }
  gameAPI: {
    scanDir: (dirPath: string) => Promise<{ version?: string; hasProject: boolean; error?: string }>
    checkDebugger: (dirPath: string) => Promise<GameConfigRead>
    enableDebugger: (dirPath: string, port?: number) => Promise<{ success: boolean; error?: string }>
    disableDebugger: (dirPath: string) => Promise<{ success: boolean; error?: string }>
    setDebuggerPort: (dirPath: string, port: number) => Promise<{ success: boolean; error?: string }>
    watchConfig: (dirPath: string) => Promise<{ success: boolean }>
    onConfigChanged: (cb: (cfg: GameConfigRead) => void) => void
    offConfigChanged: () => void
  }
  discordAPI: {
    setEnabled: (enabled: boolean) => Promise<{ success: boolean }>
    setActivity: (activity: {
      details?: string
      state?: string
      startTimestamp?: number
      endTimestamp?: number
      largeImageKey?: string
      largeImageText?: string
      smallImageKey?: string
      smallImageText?: string
      buttons?: { label: string; url: string }[]
    } | null) => Promise<{ success: boolean; connected: boolean }>
    clearActivity: () => Promise<{ success: boolean }>
    status: () => Promise<{ enabled: boolean; connected: boolean }>
  }
  fsAPI: {
    getRoot: () => Promise<string>
    listDir: (dirPath: string) => Promise<Array<{ name: string; isDir: boolean; size: number; created: number; modified: number }>>
    readFile: (filePath: string) => Promise<string>
    writeFile: (filePath: string, content: string) => Promise<void>
  }
  gameProcessAPI: {
    setWatchEnabled: (enabled: boolean) => Promise<void>
    setFocusWatchEnabled: (enabled: boolean) => Promise<void>
    onProcessDetected: (cb: () => void) => void
    onProcessLost: (cb: () => void) => void
    onFocusChanged: (cb: (inFocus: boolean) => void) => void
  }
  fileAssocAPI: {
    isRegistered: () => Promise<boolean>
    register: () => Promise<{ success: boolean; error?: string }>
    unregister: () => Promise<{ success: boolean; error?: string }>
  }
  deviceAPI: {
    getFingerprint: () => Promise<string>
    getName: () => Promise<string>
    getOS: () => Promise<string>
    getIP: () => Promise<string | null>
  }
  fuseAPI: {
    spawn: (opts?: { autoLock?: boolean; stageTour?: boolean; language?: string; cdpPort?: number; gameDirs?: Record<string, string> }) => Promise<{ success: boolean; pid?: number; port?: number; connectionToken?: string; obsUrl?: string | null; error?: string }>
    kill: () => Promise<{ success: boolean }>
    status: () => Promise<{ running: boolean; pid: number | null; port: number | null; obsUrl: string | null }>
    onExited: (cb: (data: { code: number | null; signal: string | null }) => void) => void
    offExited: () => void
    onLog: (cb: (entry: { level: string; text: string; timestamp: number }) => void) => void
    offLog: () => void
    onObsUrl: (cb: (url: string | null) => void) => void
    offObsUrl: () => void
    obsDisplays: () => Promise<Array<{ id: string; label: string; width: number; height: number; primary: boolean }>>
    obsUrlFor: (display?: string | null) => Promise<string | null>
  }
}
