<script lang="ts">
export type ButtonSize = 'slim' | 'half' | 'full' | 'flex'
// primary: stroke + body. secondary: body only. tertiary: label only. accent: accent body, no stroke.
export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'accent'
export type SystemState = 'idle' | 'processing' | 'success' | 'error'
export type ButtonMode = 'default' | 'confirm' | 'hold' | 'toggle'
// The tone colors only the layers that the variant draws. danger is for actions that destroy data.
export type ButtonTone = 'default' | 'danger'
</script>

<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue'
import { motion, AnimatePresence, animate } from 'motion-v'
import Icons, { type IconKind, type IconSize } from '../ui/Icons.vue'
import eThrobber from '../ui/eThrobber.vue'
import { useScrambleText } from '../../composables/useScrambleText'
import { useI18n } from '../../composables/useI18n'
const { t } = useI18n()

interface Props {
    size?: ButtonSize
    variant?: ButtonVariant
    mode?: ButtonMode
    tone?: ButtonTone
    label?: string
    icon?: IconKind
    iconSize?: IconSize
    systemState?: SystemState
    /** Replaces the label of a system state, e.g. a download share while processing. */
    stateLabel?: string
    disabled?: boolean
    /** confirm: content shown while armed */
    confirmLabel?: string
    confirmIcon?: IconKind
    /** hold: press duration before the click fires */
    holdMs?: number
    /** hold: show the dot-grid throbber, filled by the hold progress */
    holdThrobber?: boolean
    /** hold: labels shown in order across the hold, in place of `label` */
    holdLabels?: string[]
    /** hold: true starts a hold from outside, e.g. a held key; false cancels it */
    holdActive?: boolean
    /** toggle: current state */
    modelValue?: boolean
    /** toggle: content shown while on */
    activeLabel?: string
    activeIcon?: IconKind
}

const props = withDefaults(defineProps<Props>(), {
    size: 'slim',
    variant: 'primary',
    mode: 'default',
    tone: 'default',
    label: '',
    iconSize: 'normal',
    systemState: 'idle',
    stateLabel: '',
    disabled: false,
    confirmLabel: '',
    confirmIcon: undefined,
    holdMs: 600,
    holdThrobber: false,
    holdLabels: undefined,
    holdActive: false,
    modelValue: false,
    activeLabel: '',
    activeIcon: undefined,
})

const emit = defineEmits<{
    click: [event: MouseEvent]
    'update:modelValue': [value: boolean]
}>()

const isInteractive = computed(() => props.systemState === 'idle' && !props.disabled)

// confirm
const CONFIRM_TIMEOUT_MS = 3000
const armed = ref(false)
let armTimer: ReturnType<typeof setTimeout> | null = null

function disarm() {
    armed.value = false
    if (armTimer) { clearTimeout(armTimer); armTimer = null }
}

function arm() {
    armed.value = true
    if (armTimer) clearTimeout(armTimer)
    armTimer = setTimeout(disarm, CONFIRM_TIMEOUT_MS)
}

// hold: one 0..1 tween drives the fill, the throbber and the labels, and fires the click at 1.
type HoldSource = 'pointer' | 'external'
const holding = ref(false)
const holdProgress = ref(0)
let holdSource: HoldSource | null = null
let holdAnim: { stop: () => void } | null = null

function startHold(source: HoldSource, event?: MouseEvent) {
    if (props.mode !== 'hold' || !isInteractive.value || holding.value) return
    holding.value = true
    holdSource = source
    holdAnim?.stop()
    // A new hold continues from the current fill, so the full hold always takes holdMs.
    holdAnim = animate(holdProgress.value, 1, {
        duration: (props.holdMs / 1000) * (1 - holdProgress.value),
        ease: 'linear',
        onUpdate: (v: number) => { holdProgress.value = v },
        onComplete: () => {
            holding.value = false
            holdSource = null
            holdProgress.value = 0
            emit('click', event ?? new MouseEvent('click'))
        },
    })
}

/** A pointer release cancels only a pointer hold, and the same is true for an outside hold. */
function cancelHold(source?: HoldSource) {
    if (!holding.value || (source && source !== holdSource)) return
    holding.value = false
    holdSource = null
    holdAnim?.stop()
    holdAnim = animate(holdProgress.value, 0, {
        duration: 0.2,
        onUpdate: (v: number) => { holdProgress.value = v },
    })
}

function onPointerDown(event: PointerEvent) {
    if (event.button === 0) startHold('pointer', event)
}

function onPointerLeave() {
    cancelHold('pointer')
    if (props.mode === 'confirm') disarm()
}

watch(() => props.holdActive, (on) => {
    if (on) startHold('external')
    else cancelHold('external')
})

const holdLabel = computed(() => {
    const labels = props.holdLabels
    if (!holding.value || !labels?.length) return ''
    return labels[Math.min(labels.length - 1, Math.floor(holdProgress.value * labels.length))]
})

// With hold labels on, every label change reveals its letters in random order.
const scrambleOn = computed(() => props.mode === 'hold' && !!props.holdLabels?.length)
const shownLabel = useScrambleText(computed(() => holdLabel.value || props.label), scrambleOn)

function handleClick(event: MouseEvent) {
    if (!isInteractive.value) return
    switch (props.mode) {
        // Fires from the hold timer, never from the click itself.
        case 'hold':
            return
        case 'confirm':
            if (!armed.value) { arm(); return }
            disarm()
            emit('click', event)
            return
        case 'toggle':
            emit('update:modelValue', !props.modelValue)
            emit('click', event)
            return
        default:
            emit('click', event)
    }
}

onUnmounted(() => {
    disarm()
    holdAnim?.stop()
})

const toggleOn = computed(() => props.mode === 'toggle' && props.modelValue)

/** half and full are minimum widths, because a translated label can be longer than the English one. */
const MIN_WIDTH = { half: 140, full: 280 }

const grows = computed(() => props.size === 'half' || props.size === 'full')

const containerStyle = computed(() => {
    switch (props.size) {
        case 'half':
        case 'full': return { minWidth: `${MIN_WIDTH[props.size]}px`, height: '32px' }
        case 'flex': return { width: '100%', height: '32px' }
        default:     return { width: '48px', height: '32px' }
    }
})

interface Content {
    icon?: IconKind
    label: string
}

const confirmContent = computed<Content>(() => ({
    icon: props.confirmIcon,
    label: props.confirmLabel || t('components.button.confirm'),
}))

const activeContent = computed<Content>(() => ({
    icon: props.activeIcon ?? props.icon,
    label: props.activeLabel || props.label,
}))

const stateContent = computed<Content>(() => {
    switch (props.systemState) {
        case 'processing': return { icon: 'reload', label: props.stateLabel || t('components.button.processing') }
        case 'success':    return { icon: 'checkmark', label: props.stateLabel || t('components.button.success') }
        case 'error':      return { icon: 'cross', label: props.stateLabel || t('components.button.error') }
    }
    if (props.mode === 'confirm' && armed.value) return confirmContent.value
    if (toggleOn.value) return activeContent.value
    return { icon: props.icon, label: shownLabel.value }
})

/** Every content the button can show. The widest one sets the width, so the button keeps its width when the content changes. */
const widthContents = computed<Content[]>(() => {
    const out: Content[] = [{ icon: props.icon, label: props.label }]
    if (props.mode === 'confirm') out.push(confirmContent.value)
    if (props.mode === 'toggle') out.push(activeContent.value)
    if (props.mode === 'hold') out.push(...(props.holdLabels ?? []).map((label) => ({ icon: props.icon, label })))
    if (props.systemState !== 'idle') out.push(stateContent.value)
    return out
})

const contentKey = computed(() => `${props.systemState}:${armed.value}:${toggleOn.value}`)

const danger = computed(() => props.tone === 'danger')

type BodyKind = 'fill' | 'solid' | 'none'

interface Look {
    body: string
    hover: string
    label: string
    /** Empty draws the icon image in its own color. Set a color only where the image color does not match the label. */
    icon: string
}

interface Palette {
    stroke: string
    fill: Look
    solid: Look
    none: Look
}

const LAYERS: Record<ButtonVariant, { stroke: boolean; body: BodyKind }> = {
    primary:   { stroke: true,  body: 'fill' },
    secondary: { stroke: false, body: 'fill' },
    tertiary:  { stroke: false, body: 'none' },
    accent:    { stroke: false, body: 'solid' },
}

const PALETTE: Record<ButtonTone, Palette> = {
    default: {
        stroke: 'var(--base-600)',
        fill:  { body: 'rgba(10, 10, 10, 0.6)', hover: 'rgba(30, 30, 28, 0.75)', label: 'var(--text-main)', icon: '' },
        solid: { body: 'rgb(132, 255, 177)', hover: 'rgb(168, 255, 200)', label: 'var(--black-1)', icon: '' },
        none:  { body: 'rgba(10, 10, 10, 0)', hover: 'rgba(255, 255, 255, 0.06)', label: 'var(--text-main)', icon: '' },
    },
    danger: {
        stroke: 'var(--error-base)',
        fill:  { body: 'rgba(102, 35, 43, 0.6)', hover: 'rgba(102, 35, 43, 0.9)', label: 'var(--text-main)', icon: '' },
        solid: { body: 'var(--error-base)', hover: 'var(--error-highlight)', label: 'var(--black-1)', icon: 'var(--black-1)' },
        none:  { body: 'rgba(10, 10, 10, 0)', hover: 'rgba(255, 106, 98, 0.08)', label: 'var(--error-highlight)', icon: 'var(--error-highlight)' },
    },
}

// An armed confirm shows the red primary look on every variant, so the second click reads as the destructive step.
const ARMED: Look = { body: 'rgba(102, 35, 43, 0.85)', hover: 'rgba(102, 35, 43, 0.85)', label: 'var(--text-main)', icon: '' }
const TOGGLE_ON: Look = { body: 'var(--accent-200)', hover: 'var(--accent-200)', label: 'var(--black-1)', icon: 'var(--black-1)' }

const layers = computed(() => LAYERS[props.variant])

const look = computed<Look>(() => {
    if (armed.value) return ARMED
    if (toggleOn.value) return TOGGLE_ON
    const base = PALETTE[props.tone][layers.value.body]
    // Toggle's wrap carries the body fill, so the inset surface is clear until active.
    return props.mode === 'toggle' ? { ...base, body: 'rgba(10, 10, 10, 0)' } : base
})

const borderColor = computed(() => {
    if (armed.value) return PALETTE.danger.stroke
    return layers.value.stroke ? PALETTE[props.tone].stroke : 'rgba(0, 0, 0, 0)'
})
</script>

<template>
    <motion.div
        class="ebutton-wrap"
        :class="[`variant-${variant}`, `mode-${mode}`, `tone-${tone}`, { armed, grows, 'toggle-on': toggleOn }]"
        :style="containerStyle"
        :initial="false"
        :animate="{ borderColor }"
        :transition="{ duration: 0.15 }"
    >
        <span v-if="grows" class="sizer" :class="{ 'with-throbber': mode === 'hold' && holdThrobber }" aria-hidden="true">
            <span v-for="(content, i) in widthContents" :key="i" class="sizer-content">
                {{ content.label }}
                <Icons v-if="content.icon" :kind="content.icon" :size="iconSize" />
            </span>
        </span>
        <motion.button
            class="ebutton"
            :disabled="!isInteractive"
            :initial="false"
            :animate="{ backgroundColor: look.body, color: look.label }"
            :whileHover="isInteractive && !armed && !toggleOn ? { backgroundColor: look.hover } : {}"
            :whileTap="isInteractive ? { scale: 0.94 } : {}"
            :transition="{ duration: 0.15 }"
            @click="handleClick"
            @pointerdown="onPointerDown"
            @pointerup="cancelHold('pointer')"
            @pointercancel="cancelHold('pointer')"
            @pointerleave="onPointerLeave"
        >
            <div
                v-if="mode === 'hold'"
                class="hold-fill"
                :style="{ transform: `scaleX(${holdProgress})` }"
            />
            <AnimatePresence>
                <motion.span
                    v-if="mode === 'hold' && holdThrobber && holding"
                    key="hold-throbber"
                    class="hold-throbber"
                    :initial="{ opacity: 0, width: 0 }"
                    :animate="{ opacity: 1, width: 18 }"
                    :exit="{ opacity: 0, width: 0 }"
                    :transition="{ duration: 0.15 }"
                >
                    <eThrobber :progress="holdProgress" :active="holding" :tone="danger ? 'danger' : 'accent'" />
                </motion.span>
            </AnimatePresence>
            <AnimatePresence mode="wait">
                <motion.div
                    :key="contentKey"
                    :initial="{ opacity: 0, y: -8 }"
                    :animate="{ opacity: 1, y: 0 }"
                    :exit="{ opacity: 0, y: 8 }"
                    :transition="{ duration: 0.15 }"
                    class="button-content"
                >
                    <span v-if="stateContent.label && props.size !== 'slim'" class="label">
                        {{ stateContent.label }}
                    </span>
                    <Icons
                        v-if="stateContent.icon"
                        :kind="stateContent.icon"
                        :size="iconSize"
                        :color="look.icon"
                        :class="{ spinning: systemState === 'processing' }"
                    />
                </motion.div>
            </AnimatePresence>
        </motion.button>
    </motion.div>
</template>

<style scoped>
.ebutton-wrap {
    position: relative;
    box-sizing: border-box;
    overflow: hidden;
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
}

.variant-secondary.ebutton-wrap,
.variant-tertiary.ebutton-wrap,
.variant-accent.ebutton-wrap {
    border-color: transparent;
}

.variant-tertiary .ebutton {
    background: transparent;
}

.ebutton {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2);
    border: none;
    background: var(--black-1-a);
    color: var(--text-main);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
}

.ebutton,
.sizer {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-3);
    font-weight: var(--font-weight-3);
}

.variant-accent .ebutton {
    background: var(--accent-200);
    color: var(--black-1);
}

.variant-accent .ebutton,
.variant-accent .sizer {
    font-weight: var(--font-weight-2);
}

/* The sizer and the button share one cell, so the cell is as wide as the widest content. */
.ebutton-wrap.grows {
    display: grid;
    grid-template-rows: 100%;
    flex-shrink: 0;
    width: max-content;
    max-width: 100%;
}

/* contain keeps the visible label out of the width, because its letters change during a hold. */
.grows > .ebutton {
    grid-area: 1 / 1;
    contain: inline-size;
}

.sizer {
    grid-area: 1 / 1;
    display: grid;
    min-width: 0;
    padding: 0 var(--space-2);
    visibility: hidden;
}

.sizer.with-throbber {
    padding-right: calc(var(--space-2) + 18px);
}

.sizer-content {
    grid-area: 1 / 1;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    white-space: nowrap;
}

.mode-toggle.ebutton-wrap {
    padding: var(--space-0);
    background: var(--black-1-a);
}

.mode-toggle .ebutton {
    background: transparent;
    corner-shape: bevel;
    border-radius: 4px 0 4px 0;
}

.toggle-on .ebutton {
    color: var(--black-1);
}

.hold-fill {
    position: absolute;
    inset: 0;
    z-index: 0;
    transform-origin: left center;
    background: rgba(132, 255, 177, 0.25);
    pointer-events: none;
}

.tone-danger .hold-fill {
    background: rgba(255, 106, 98, 0.35);
}

/* Opens from 0 to the throbber (14px) plus the gap. The negative margin cancels the flex gap while it is closed. */
.hold-throbber {
    position: relative;
    z-index: 1;
    display: flex;
    overflow: hidden;
    margin-right: calc(-1 * var(--space-1));
}

.button-content {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
}

.label {
    user-select: none;
    -webkit-user-select: none;
    white-space: nowrap;
    color: inherit;
}

.ebutton:focus-visible {
    outline: 2px solid var(--accent-200);
    outline-offset: 2px;
}

.ebutton:disabled {
    opacity: 0.4;
    cursor: not-allowed;
}

.spinning {
    animation: spin 1s linear infinite;
}

@keyframes spin {
    from { transform: rotate(0deg); }
    to   { transform: rotate(360deg); }
}
</style>
