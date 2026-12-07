import type { InjectionKey, Ref } from 'vue'

/** Whether the phone navigation drawer is open. Provided by IuShell; injected by headers and the sidebar. */
export const SHELL_NAV: InjectionKey<Ref<boolean>> = Symbol('iu-shell-nav')
