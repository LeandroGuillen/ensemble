/** Keyboard activation and modified clicks keep their normal edit behavior. */
export function isPlainRecordClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}
