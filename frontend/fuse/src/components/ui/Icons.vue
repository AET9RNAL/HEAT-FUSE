<script lang="ts">
export type IconSize = 'small' | 'normal' | 'large' | 'xlarge'
export type IconKind =
  | 'app-icon'
  | 'cross'
  | 'home'
  | 'settings'
  | 'plugins'
  | 'about'
  | 'missing'
  | 'discover'
  | 'minimize'
  | 'maximize'
  | 'fuse-logo-full'
  | 'content'
  | 'more'
  | 'delete'
  | 'downloading'
  | 'file'
  | 'folder'
  | 'reload'
  | 'reset'
  | 'steam'
  | 'wgc'
  | 'missingImage'
  | 'play'
  | 'stop'
  | 'console'
  | 'list'
  | 'arrow-left'
  | 'filter'
  | 'tags'
  | 'download'
  | 'checkmark'
  | 'user'
  | 'sign-in'
  | 'sign-out'
  | 'cloud'
  | 'unlock'
  | 'password'
  | 'views'
  | 'obs'
  | 'monitor'
  | 'eyedropper'
  | 'chevron-down'
  | 'bug'
  | 'improvement'
  | 'hide'
  | 'minimizeWindow'
  | 'minimized'
  | 'discord'
  | 'gitHub'
  | 'bhance'
  | 'buyMeACoffe'
  | 'launch'
  | 'platform'
  | 'tags'
  | 'google'
  | 'rive'
  | 'vue'
  | 'motion'
  | 'ae'
  | 'figma'
  | 'external'
  | 'warning'
  | 'canvasUI'
  | 'launcher'
  | 'grid'
  | 'alignLeft'
  | 'alignHorizontalCenter'
  | 'alignRight'
  | 'alignTop'
  | 'alignVerticalCenter'
  | 'alignBottom'
  | 'plugin'
  | 'flipVertical'
  | 'flipHorizontal'
  | 'transparency'
  | 'grid'
  | 'overlay'
  | 'lock'
  | 'unlock'
  | 'interactive'
  | 'permission'
  | 'cpu'
  | 'memory'
  | 'sound'
  | 'gpu'
  | 'language'
  | 'mouse'
  | 'defender'
  | 'attacker'
  | 'marksman'
  | 'xbox'
  | 'psFive'
  | 'controller'
  | 'arrowDown'
  | 'arrowUp'
  | 'database'  
  | 'calibration'
  | 'exe'
  | 'upload'
  | 'heatLogo'
  | 'pluginRuntime'
  | 'pluginOverride'
  | 'pluginHybrid'
  | 'restore'
  | 'pin'
  | 'favorite'
  | 'search'
  | 'hangar'
  | 'world'
  | 'prefab'
  | 'keybind'
  | 'bolt'
  | 'boltOutline'
  | 'boltOff'
  | 'skip'
  | 'spinner'
  | 'crossBold'
  | 'overrideNone'
  | 'overrideOff'
  | 'restart'

/** One number for each icon instance, shared by all of them. */
let inlineCount = 0
</script>

<script setup lang="ts">
import { computed } from 'vue'

const svgModules = import.meta.glob('../../assets/icons/*.svg', { query: '?raw', import: 'default', eager: true })

const props = withDefaults(defineProps<{
  kind?: IconKind
  size?: IconSize
  color?: string
  alt?: string
}>(), {
  kind: 'missing',
  size: 'normal',
  color: '',
})

const sizeMap: Record<IconSize, number> = {
  small:  12,
  normal: 16,
  large:  24,
  xlarge: 48,
}

const iconSize = computed(() => sizeMap[props.size])

const iconSrc = computed(() =>
  new URL(`../../assets/icons/${props.kind}.svg`, import.meta.url).href
)

function sanitizeColor(color: string): string {
  return color.replace(/[^a-zA-Z0-9#(),.\s%\-]/g, '')
}

// An inline SVG shares the document's id space. Two copies of one icon give one clipPath id twice, and url(#id)
// takes the first one, which can sit in a hidden tab: the clip then fails and the icon draws nothing.
const uid = `i${++inlineCount}`

const svgContent = computed(() => {
  if (!props.color) return ''
  const key = `../../assets/icons/${props.kind}.svg`
  let svg = svgModules[key] as string
  if (!svg) return ''
  const safeColor = sanitizeColor(props.color)
  svg = svg.replace(/stroke="(?!none)[^"]*"/g, `stroke="${safeColor}"`)
  svg = svg.replace(/fill="(?!none)[^"]*"/g, `fill="${safeColor}"`)
  svg = svg.replace(/width="[^"]*"/, `width="${iconSize.value}"`)
  svg = svg.replace(/height="[^"]*"/, `height="${iconSize.value}"`)
  svg = svg.replace(/\bid="([^"]+)"/g, `id="$1-${uid}"`)
  svg = svg.replace(/url\(#([^)]+)\)/g, `url(#$1-${uid})`)
  svg = svg.replace(/href="#([^"]+)"/g, `href="#$1-${uid}"`)
  return svg
})
</script>

<template>
  <span
    v-if="color && svgContent"
    class="icon"
    :style="{ width: iconSize + 'px', height: iconSize + 'px' }"
    v-html="svgContent"
  />
  <img
    v-else
    :src="iconSrc"
    :width="iconSize"
    :height="iconSize"
    :alt="alt ?? kind"
    class="icon"
  />
</template>

<style scoped>
.icon {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
  line-height: 0;
  -webkit-user-drag: none;
  user-select: none;
  pointer-events: none;
}
</style>
