// The tag that announces an attachment in a prompt, shared by the Claude and Grok drivers.
import type { Attachment } from "@odin/shared/api";

export const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The tag that announces an image attachment (followed by the image block). */
export function imageTag(a: Pick<Attachment, "name" | "mediaType">): string {
  return `<attachment name="${escapeAttr(a.name)}" media-type="${escapeAttr(a.mediaType)}" />`;
}
