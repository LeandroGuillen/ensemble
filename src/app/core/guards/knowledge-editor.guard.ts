import { CanDeactivateFn } from '@angular/router';
export const knowledgeEditorGuard: CanDeactivateFn<{ canLeave(): boolean | Promise<boolean> }> = (
  component
) => component.canLeave();
