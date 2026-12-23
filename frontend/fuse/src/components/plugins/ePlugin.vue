<script setup lang="ts">
import { computed, ref } from 'vue'
import eCheckbox from '../inputs/eCheckbox.vue'
import eToggle from '../inputs/eToggle.vue'
import eContextMenu, { type MenuOption } from '../ui/eContextMenu.vue'
import Icons from '../ui/Icons.vue'
import ePluginStatus from './ePluginStatus.vue'
import eOverrideStatus from './eOverrideStatus.vue'
import type { PluginRecord } from '../../stores/plugins'
import { useAppStore } from '../../stores/app'
import { cdnUrl, type RegistryProject } from '../../utils/registry-api'
import { overrideView, presetLabel } from '../../utils/overrideState'
import { richStrong } from '../../utils/richText'
import { useI18n } from '../../composables/useI18n'

const { t } = useI18n()
const appStore = useAppStore()

const props = withDefaults(defineProps<{
  plugin: PluginRecord
  selected?: boolean
  enabled: boolean
  thumbnail?: string
  menuOptions?: MenuOption[]
  marketplaceProject?: RegistryProject | null
  /** A newer registry version of this file. */
  updateVersion?: string | null
}>(), {
  selected: false,
  menuOptions: () => [],
  marketplaceProject: null,
  updateVersion: null,
})

const emit = defineEmits<{
  'update:selected': [value: boolean]
  'update:enabled': [value: boolean]
  'marketplace-click': [projectId: string]
}>()

const mpIconUrl = computed(() => cdnUrl(props.marketplaceProject?.icon_key))

const rowEl = ref<HTMLElement | null>(null)

const filename = computed(() =>
  `${props.plugin.name}-${props.plugin.version}.fuse`
)

const statusLabel = computed(() => t(`components.plugin.status.${props.plugin.status}`))

// An override-only plugin has no process, so its runtime tile shows only a reason FUSE did not take it.
const showRuntime = computed(() =>
  props.plugin.hasRuntime !== false || props.plugin.status === 'skipped' || props.plugin.status === 'error')

const override = computed(() => props.plugin.overrides ? overrideView(props.plugin.overrides, appStore.gameRunning) : null)
const overrideTip = computed(() => {
  const v = override.value
  if (!v) return ''
  const text = t(`components.plugin.overrides.text.${v.kind}`, { preset: richStrong(presetLabel(v, props.plugin.name)) })
  return v.reason && (v.kind === 'failed' || v.kind === 'outdated') ? `${text} ${v.reason}` : text
})
</script>

<template>
  <div ref="rowEl" class="e-plugin">
    <div class="col-select">
      <eCheckbox
        :model-value="selected"
        :width="18"
        :height="18"
        @update:model-value="emit('update:selected', $event)"
      />
    </div>

    <div class="col-thumb">
      <div class="icon-thumb" :class="{ 'icon-thumb--empty': !mpIconUrl && !thumbnail }">
        <img v-if="mpIconUrl" :src="mpIconUrl" class="thumb-img" alt="" />
        <img v-else-if="thumbnail" :src="thumbnail" class="thumb-img" alt="" />
        <Icons v-else kind="missingImage" size="large" />
      </div>
    </div>

    <div class="col-info">
      <div class="title-row">
        <span
          class="name"
          :class="{ 'name--linked': marketplaceProject }"
          @click="marketplaceProject && emit('marketplace-click', marketplaceProject.id)"
        >{{ marketplaceProject?.name ?? plugin.name }}</span>
        <span class="by">{{ t('components.plugin.by') }}</span>
        <span class="author">{{ marketplaceProject?.owner?.username ?? plugin.author ?? '—' }}</span>
      </div>
      <span class="description">{{ marketplaceProject?.summary ?? plugin.description }}</span>
    </div>

    <div class="col-version">
      <span class="version">{{ plugin.version }}</span>
      <span
        v-if="updateVersion && marketplaceProject"
        class="update"
        @click="emit('marketplace-click', marketplaceProject.id)"
      >{{ t('registry.updateTo', { version: updateVersion }) }}</span>
      <span v-else class="filename">{{ filename }}</span>
    </div>

    <div class="col-status">
      <ePluginStatus v-if="showRuntime" :status="plugin.status" :label="statusLabel" />
      <eOverrideStatus v-if="override" :kind="override.kind" :label="overrideTip" />
    </div>

    <div class="col-actions">
      <eToggle
        :model-value="enabled"
        :width="48"
        :height="24"
        @update:model-value="emit('update:enabled', $event)"
      />
<eContextMenu
        :options="menuOptions"
        :keystrokeTarget="rowEl"
        :keystrokeKey="'Control'"
        :keystrokeMode="'hold'"
        placement="bottom"
        trigger-icon="more"
      />
    </div>
  </div>
</template>

<style scoped>
.e-plugin {
  display: grid;
  grid-template-columns: var(--plugin-grid-cols);
  align-items: center;
  padding: 0 var(--space-4);
  width: 100%;
  box-sizing: border-box;
  min-height: 48px;
}

.col-select {
  display: flex;
  align-items: center;
  justify-content: center;
}

.col-thumb {
  display: flex;
  align-items: center;
}

.icon-thumb {
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.icon-thumb--empty {
  background: #1c1c1c;
}

.thumb-img {
  user-select: none;
  -webkit-user-select: none;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.col-info {
  display: flex;
  flex-direction: column;
  gap: var(--space-0);
  padding: 0 10px;
  min-width: 0;
  overflow: hidden;
}

.title-row {
  display: flex;
  align-items: center;
  gap: var(--space-0);
  overflow: hidden;
  min-width: 0;
}

.name {
  font-family: var(--font-primary);
  font-size: var(--main-font-size-3);
  font-weight: var(--font-weight-2);
  color: var(--text-main);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex-shrink: 1;
  user-select: none;
  -webkit-user-select: none;
}

.name--linked {
  cursor: pointer;
  color: var(--accent-200);
}
.name--linked:hover { opacity: 0.75; }

.by {
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  font-weight: var(--font-weight-3);
  color: var(--text-muted);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
}

.author {
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  font-weight: var(--font-weight-3);
  color: var(--text-main);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
  text-overflow: ellipsis;
}

.description {
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  font-weight: var(--font-weight-3);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  -webkit-user-select: none;
}

.col-version {
  display: flex;
  flex-direction: column;
  gap: var(--space-0);
  min-width: 0;
  padding-left: var(--space-5);
}

.version {
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  font-weight: var(--font-weight-2);
  color: var(--text-main);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
}

.update {
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  color: var(--accent-600);
  text-transform: uppercase;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}
.update:hover {
  text-decoration: underline;
}

.filename {
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  font-weight: var(--font-weight-3);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  -webkit-user-select: none;
}

.col-status {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.col-actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
</style>
