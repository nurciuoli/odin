// useCopy — clipboard write with a short-lived "copied" flag for the check
// icon / sr-only announcement. Shared by code blocks, diffs and chat messages.
import { onBeforeUnmount, ref } from 'vue'

export async function writeClipboard(text: string): Promise<boolean> {
  try {
    const desktop = window.odinDesktop
    if (desktop?.writeClipboard) {
      await desktop.writeClipboard(text)
      return true
    }
  } catch {
    // An older or unavailable shell can still use the browser clipboard.
  }
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Restricted browser contexts can still allow a user-initiated copy command.
  }
  let written = false
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    event.clipboardData.setData('text/plain', text)
    event.preventDefault()
    written = true
  }
  document.addEventListener('copy', onCopy)
  try {
    return !!document.execCommand?.('copy') && written
  } catch {
    return false
  } finally {
    document.removeEventListener('copy', onCopy)
  }
}

export function useCopy(resetMs = 1500) {
  const copied = ref(false)
  const copyFailed = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  async function copy(text: string): Promise<boolean> {
    const success = await writeClipboard(text)
    copied.value = success
    copyFailed.value = !success
    clearTimeout(timer)
    timer = setTimeout(() => {
      copied.value = false
      copyFailed.value = false
    }, resetMs)
    return success
  }

  onBeforeUnmount(() => clearTimeout(timer))
  return { copied, copyFailed, copy }
}
