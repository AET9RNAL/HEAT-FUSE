export interface TranslationSchema {
    common: {
        cancel: string
        confirm: string
        ok: string
        brandName: string
        gameName: string
        close: string
    }
    apptitlebar: {
        close: string
        minimize: string
        maximize: string
        windowControls: string
    }
    appnav: {
        home: string
        discover: string
        settings: string
        plugins: string
        about: string
        account: string
    }
    apphome: {
        searchPlaceholder: string
        discover: string
        filtering: string
        refresh: string
        updateAll: string
        filters: {
            all: string
            active: string
            disabled: string
        }
    }
    applaunch: {
        launch: string
        stop: string
        showInExplorer: string
        versionFallback: string
        calibratePrompt: string
        calibrateHint: string
        lockedPrompt: string
        copyObsUrl: string
        copyObsUrlFor: string
        obsUrlCopied: string
        autoLockOn: string
        autoLockOff: string
        launchTip: string
        stopTip: string
        notifications: {
            fuseDisabledTitle: string
            fuseDisabledMessage: string
            noGamePathTitle: string
            noGamePathMessage: string
            crashedTitle: string
            crashedMessage: string
            stalledTitle: string
            stalledMessage: string
        }
    }
    appsettings: {
        language: {
            label: string
            desc: string
        }
        gameInstallation: {
            title: string
            platform: string
            gameDirectory: string
        }
        masterSwitch: {
            title: string
            enableFuse: string
            enable: string
            disable: string
        }
        general: {
            title: string
            launchAtStartup: string
            startMinimized: string
            closeMinimizes: string
            checkUpdates: string
            discordRpc: string
            fileAssoc: string
        }
        qol: {
            title: string
            startWithGame: string
            hideOnFocusLoss: string
            stagePerfWidget: string
        }
        audio: {
            title: string
            volume: string
            muted: string
        }
        notifications: {
            gameConfigChangedTitle: string
            gameConfigChangedMessage: string
            invalidPathTitle: string
            invalidPathMessage: string
        }
        keybindings: {
            title: string
            columnAction: string
            columnBinding: string
            rebind: string
            latinOnlyTitle: string
            latinOnly: string
        }
        developer: {
            title: string
            overlayReload: string
            overlayReloadDesc: string
            sourceDir: string
            sourceDirDesc: string
            pluginReload: string
            pluginReloadDesc: string
            overlayDevtools: string
        }
    }
    appabout: {
        wip: string
    }
    appdiscover: {
        wip: string
    }
    components: {
        loading: string
        error: string
        button: {
            processing: string
            success: string
            error: string
            confirm: string
        }
        status: {
            none: string
            initializing: string
            connecting: string
            running: string
            error: string
        }
        notification: {
            defaultTitle: string
            dependencyErrorTitle: string
            dependencyErrorMessage: string
            dismiss: string
        }
        dirSelector: {
            placeholder: string
        }
        pluginList: {
            columnPlugin: string
            columnVersion: string
            columnStatus: string
            columnActions: string
            emptyNoPlugins: string
            emptyNoMatch: string
        }
        plugin: {
            by: string
            status: {
                active: string
                error: string
                pending: string
                loading: string
                skipped: string
                disabled: string
            }
            menu: {
                settings: string
                showInExplorer: string
                delete: string
            }
            reloadWarningTitle: string
            reloadWarningMessage: string
            delete: {
                title: string
                dependents: string
                via: string
                alone: string
                stops: string
                failed: string
                count: string
                countOne: string
                hold1: string
                hold2: string
                hold3: string
            }
        }
        releaseNotes: {
            title: string
            version: string
            loading: string
            empty: string
            viewOnline: string
            close: string
        }
        contextMenu: {
            more: string
        }
        console: {
            searchPlaceholder: string
            clear: string
            empty: string
            filters: {
                all: string
                error: string
                warn: string
                info: string
            }
        }
    }
    ftue: {
        skip: string
        start: string
        back: string
        next: string
        done: string
        skipHold1: string
        skipHold2: string
        skipHold3: string
        sample: string
    }
    apptour: Record<
        | 'welcome' | 'nav' | 'plugins' | 'pluginTypes' | 'search' | 'views'
        | 'discover' | 'discoverTools' | 'account'
        | 'settings' | 'platform' | 'gameDir' | 'gameConfig' | 'keybinds'
        | 'launch' | 'about', {
        title: string
        body: string
    }>
    stagetour: Record<
        | 'unlock' | 'welcome' | 'overlay' | 'info' | 'perms' | 'inspector' | 'toolbar'
        | 'plugins' | 'done' | 'interactive' | 'click' | 'leave' | 'help', {
        title: string
        body: string
    }> & {
        /** setupBody: the last card when plugin setup starts after the tour. */
        help: { setupBody: string }
        demo: {
            name: string
            count: string
            networkReason: string
            storageReason: string
        }
    }
}
