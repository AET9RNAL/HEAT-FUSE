import { computed, type ComputedRef } from 'vue'
import { useAppStore } from '../stores/app'
import { useI18n } from './useI18n'
import type { TipOptions } from '../directives/vTip'
import steamPathGuide from '../assets/ftue/STEAM.webm?url'
import wgcPathGuide from '../assets/ftue/WG.webm?url'

/** Help for the game path setting: the steps and the video for the selected platform. */
export function useGamePathTip(): ComputedRef<TipOptions> {
    const store = useAppStore()
    const { t } = useI18n()

    return computed(() => {
        const steam = store.gamePlatform === 'steam'
        return {
            text: t(steam ? 'apponboarding.pathTipSteam' : 'apponboarding.pathTipWgc'),
            media: { src: steam ? steamPathGuide : wgcPathGuide, width: 400, height: 206 },
            delay: 150,
        }
    })
}
