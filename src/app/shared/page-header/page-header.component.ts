import { Component, inject, Input } from '@angular/core';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';

@Component({
    selector: 'app-page-header',
    imports: [],
    templateUrl: './page-header.component.html',
    styleUrls: ['./page-header.component.scss']
})
export class PageHeaderComponent {
  readonly navigationLayout = inject(NavigationLayoutService);
  @Input() shelfLabel: boolean | string = false;
  @Input() title: string = '';
}
