import { Component, Directive, ElementRef, inject, input, ViewEncapsulation } from '@angular/core';

@Directive({
  selector: 'button[appViewTab], a[appViewTab]',
  host: {
    class: 'view-tab',
    '[attr.aria-pressed]': 'isButton ? active() : null',
    '[attr.aria-current]': '!isButton && active() ? "page" : null',
  },
})
export class ViewTabDirective {
  readonly active = input.required<boolean>({ alias: 'appViewTab' });
  readonly isButton = inject(ElementRef).nativeElement.tagName === 'BUTTON';
}

@Component({
  selector: 'app-view-tabs',
  template: '<ng-content />',
  styleUrl: './view-tabs.component.scss',
  encapsulation: ViewEncapsulation.None,
  host: {
    role: 'group',
    '[attr.aria-label]': 'label()',
  },
})
export class ViewTabsComponent {
  readonly label = input.required<string>();
}
