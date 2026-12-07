<script setup lang="ts">
// IuHeader.vue — the 48px header band: location on the left, actions on the
// right, nothing hardcoded in the middle. Content comes in entirely through
// slots so the same band works for a search box, a breadcrumb, a primary
// action button, an avatar — whatever the page needs — without this
// component knowing about any of them.
//
// On a phone (600px and narrower) the sidebar is hidden, so the band starts with a button that opens it.
import { computed, inject } from 'vue'
import { IuButton } from '@/components/Button'
import { IuIcon } from '@/components/Icon'
import { SHELL_NAV } from './nav'

const nav = inject(SHELL_NAV, null)
const hasNav = nav !== null
const navOpen = computed(() => nav?.value ?? false)
function toggleNav() {
  if (nav) nav.value = !nav.value
}
</script>

<template>
  <div class="iu-header">
    <IuButton
      v-if="hasNav"
      class="iu-header__nav"
      variant="ghost"
      size="sm"
      icon-only
      aria-label="Open navigation"
      aria-controls="primary-navigation"
      :aria-expanded="navOpen"
      @click="toggleNav"
    >
      <template #icon><IuIcon name="menu" :size="20" /></template>
    </IuButton>
    <div class="iu-header__start"><slot name="breadcrumb" /></div>
    <div class="iu-header__end"><slot name="actions" /></div>
  </div>
</template>

<style>
.iu-header {
  height: 48px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 14px;
  background: var(--iu-ground);
  border-bottom: 1px solid var(--iu-border-quiet);
  /* the header does not float, so it gets no shadow — only a hairline */
}
.iu-header__nav {
  display: none;
  flex: none;
  margin-left: -6px;
}
@media (max-width: 600px) {
  .iu-header {
    gap: 8px;
    padding: 0 10px;
  }
  .iu-header__nav {
    display: inline-flex;
  }
}
.iu-header__start {
  display: flex;
  align-items: center;
  min-width: 0;
  flex: 1;
}
.iu-header__end {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex: none;
}
</style>
