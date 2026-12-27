<script setup lang="ts">
import { onBeforeUnmount, onMounted, onUnmounted, ref, useId } from 'vue'
import { animate, motion } from 'motion-v'
import eRichText from '../ui/eRichText.vue'
import { Dynamics } from '../../composables/useMotion'

const props = withDefaults(defineProps<{
    title: string
    /** Muted text after the title, such as a date. */
    meta?: string
    body?: string
    /** Vertical label on the strip. */
    tag?: string
    width?: number
    /** Esc and a click on the backdrop emit close. */
    dismissible?: boolean
    /** danger: a red strip, for an action that removes something. */
    tone?: 'brand' | 'danger'
}>(), {
    meta: '',
    body: '',
    tag: '',
    width: 467,
    dismissible: true,
    tone: 'brand',
})

const emit = defineEmits<{ close: [] }>()

const titleId = useId()
const bodyId = useId()

// The wipe covers the title row at 40%, holds, then leaves to the right.
const WIPE = { duration: 0.6, times: [0, 0.4, 0.5, 1], ease: Dynamics.snappy.ease }
// Text shows while the wipe covers it.
const REVEAL = { duration: 0, delay: WIPE.duration * WIPE.times[1] }

const REVEAL_FROM = 0.97
const REVEAL_DELAY = 0.2
const surfaceEl = ref<HTMLElement | null>(null)
let revealAnim: { stop: () => void } | null = null
let reveal = REVEAL_FROM

function tweenReveal(from: number, to: number, transition: typeof Dynamics.snappy | typeof Dynamics.default, delay = 0): void {
    const el = surfaceEl.value
    if (!el) return
    revealAnim?.stop()
    const set = (v: number): void => {
        reveal = v
        el.style.setProperty('--modal-reveal', String(v))
    }
    // Set the first frame now, so the card does not paint one frame at full width.
    set(from)
    revealAnim = animate(from, to, { ...transition, delay, onUpdate: set })
}

function dismiss(): void {
    if (props.dismissible) emit('close')
}

function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') dismiss()
}

onMounted(() => {
    tweenReveal(REVEAL_FROM, 1, Dynamics.snappy, REVEAL_DELAY)
    document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => tweenReveal(reveal, REVEAL_FROM, Dynamics.default))
onUnmounted(() => {
    revealAnim?.stop()
    document.removeEventListener('keydown', onKey)
})
</script>

<template>
    <motion.div
        class="e-modal-backdrop"
        :initial="{ opacity: 0 }"
        :animate="{ opacity: 1 }"
        :exit="{ opacity: 0 }"
        :transition="Dynamics.default"
        @mousedown.self="dismiss"
    >
        <motion.div
            class="e-modal"
            role="dialog"
            aria-modal="true"
            :aria-labelledby="titleId"
            :aria-describedby="body ? bodyId : undefined"
            :style="{ '--modal-w': `min(${width}px, calc(100vw - 32px))` }"
            :initial="{ opacity: 0 }"
            :animate="{ opacity: 1 }"
            :exit="{ opacity: 0 }"
            :transition="Dynamics.smooth"
        >
            <div ref="surfaceEl" class="modal-surface">
                <motion.div
                    class="modal-inner"
                    :initial="{ x: '-2%' }"
                    :animate="{ x: '0%' }"
                    :transition="Dynamics.smooth"
                >
                    <div class="modal-content">
                        <div class="modal-head">
                            <motion.h2
                                :id="titleId"
                                :key="`title:${title}`"
                                class="modal-title"
                                :initial="{ opacity: 0 }"
                                :animate="{ opacity: 1 }"
                                :transition="REVEAL"
                            >{{ title }}</motion.h2>
                            <motion.span
                                v-if="meta"
                                :key="`meta:${title}`"
                                class="modal-meta"
                                :initial="{ opacity: 0 }"
                                :animate="{ opacity: 1 }"
                                :transition="REVEAL"
                            >{{ meta }}</motion.span>
                            <span class="modal-head-dots" aria-hidden="true" />
                            <motion.span
                                :key="`wipe:${title}`"
                                class="modal-wipe"
                                aria-hidden="true"
                                :initial="{ x: '-101%' }"
                                :animate="{ x: ['-101%', '0%', '0%', '101%'] }"
                                :transition="WIPE"
                            />
                        </div>
                        <slot />
                        <p v-if="body" :id="bodyId" class="modal-body"><eRichText :text="body" /></p>
                    </div>
                    <div v-if="$slots.controls" class="modal-controls">
                        <slot name="controls" />
                    </div>
                </motion.div>

                <div class="modal-strip" :class="`modal-strip--${tone}`" aria-hidden="true">
                    <span class="modal-strip-dots" />
                    <span v-if="tag" class="modal-tag">{{ tag }}</span>
                </div>
            </div>
        </motion.div>
    </motion.div>
</template>

<style scoped>
/* Starts below the title bar, so the window controls stay usable. */
.e-modal-backdrop {
    position: fixed;
    inset: 48px 0 0 0;
    z-index: 10001;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(8px);
}

.e-modal {
    width: var(--modal-w);
}

/* The surface grows from the center. Text, buttons and strip keep their size and follow its width. */
.modal-surface {
    position: relative;
    box-sizing: border-box;
    width: calc(var(--modal-w) * var(--modal-reveal, 1));
    margin-inline: auto;
    background: var(--black-2-a);
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    overflow: hidden;
}

.modal-surface::before {
    content: '';
    position: absolute;
    inset: 0;
    backdrop-filter: blur(16px);
    pointer-events: none;
}

.modal-inner {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
}

.modal-content {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-6) var(--space-5) var(--space-5);
}

.modal-head {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    overflow: hidden;
}

.modal-wipe {
    position: absolute;
    inset: 0;
    z-index: 1;
    background: var(--base-50);
    pointer-events: none;
}

.modal-title {
    margin: 0;
    font-family: var(--font-primary);
    font-size: var(--main-font-size-2);
    font-weight: var(--font-weight-2);
    line-height: normal;
    color: var(--text-main);
    text-transform: uppercase;
    user-select: none;
    -webkit-user-select: none;
}

.modal-meta {
    flex-shrink: 0;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
    color: var(--text-muted);
    text-transform: uppercase;
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
}

.modal-head-dots {
    flex: 1;
    min-width: 0;
    height: 14px;
    background: conic-gradient(from 270deg at 1px 1px, var(--base-600) 25%, transparent 0) 0 0 / 5px 5px;
}

/* pre-line: a line break in the body starts a new line. */
.modal-body {
    margin: 0;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 1.5;
    color: var(--text-muted);
    white-space: pre-line;
    user-select: none;
    -webkit-user-select: none;
}

/* A band of its own, so the actions read as one group apart from the content. */
.modal-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-6) var(--space-3) var(--space-9);
    background: var(--black-3-a);
    border-top: 1px solid var(--base-600);
}

.modal-strip {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 2;
    width: 24px;
    background: #84ffb1;
}

.modal-strip--danger {
    background: var(--error-base);
}

.modal-strip-dots {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 54px;
    background: conic-gradient(from 270deg at 2px 2px, var(--black-1) 25%, transparent 0) 6px 5px / 10px 10px;
}

.modal-tag {
    position: absolute;
    bottom: 17px;
    left: 50%;
    writing-mode: vertical-rl;
    transform: translateX(-50%) rotate(180deg);
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-5);
    line-height: 10px;
    color: var(--black-1);
    user-select: none;
    -webkit-user-select: none;
}
</style>
