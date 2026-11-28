import { FormBuilder } from '@angular/forms';
import { CastDetailComponent } from './cast-detail.component';

describe('CastDetailComponent available characters', () => {
  it('excludes Lore figures, Drawer drafts, and selected characters from the New Cast picker', () => {
    const component: CastDetailComponent = Object.create(CastDetailComponent.prototype);
    Object.assign(component, {
      isNewCast: true,
      castForm: new FormBuilder().group({ characterIds: [['selected']] }),
      categories: [],
      characters: [
        { id: 'available', name: 'Available' },
        { id: 'selected', name: 'Selected' },
        { id: 'lore', name: 'Lore figure', lore: true },
        { id: 'draft', name: 'Drawer draft', draft: true },
      ],
    });

    expect(component.getAvailableCharacters().map(character => character.id)).toEqual(['available']);
  });
});
