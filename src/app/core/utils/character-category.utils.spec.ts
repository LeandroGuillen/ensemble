import {
  characterUsesCategory, characterUsesTag, isEffectiveCategoryEnabled,
  normalizeBookCategories, normalizeBookTags, resolveEffectiveCategory, resolveEffectiveTags,
} from './character-category.utils';

describe('character-category.utils', () => {
  it('resolves effective category/tags with book overrides and visibility checks', () => {
    const ch = { category: 'antagonist', tags: ['magic'], bookCategories: { b2: 'lead' }, bookTags: { b2: ['cursed'] } };
    expect(resolveEffectiveCategory(ch)).toBe('antagonist');
    expect(resolveEffectiveCategory(ch, 'b2')).toBe('lead');
    expect(resolveEffectiveCategory(ch, 'b1')).toBe('antagonist');
    expect(resolveEffectiveTags(ch, null)).toEqual(['magic']);
    expect(resolveEffectiveTags(ch, 'b2')).toEqual(['cursed']);
    expect(resolveEffectiveTags({ tags: ['pogo'] }, 'b1')).toEqual(['pogo']);

    expect(isEffectiveCategoryEnabled(ch, '', ['lead', 'antagonist'], ['lead'])).toBeFalse();
    expect(isEffectiveCategoryEnabled(ch, 'b2', ['lead', 'antagonist'], ['lead'])).toBeTrue();
    expect(isEffectiveCategoryEnabled({ category: 'legacy' }, '', ['lead'], [])).toBeTrue();
  });

  it('normalizes and prunes bookCategories and bookTags', () => {
    expect(normalizeBookCategories(null)).toBeUndefined();
    expect(normalizeBookCategories([])).toBeUndefined();
    expect(normalizeBookCategories({ b1: 'lead', b2: '  side  ', b3: '', b4: 42 }, ['b1', 'b2']))
      .toEqual({ b1: 'lead', b2: 'side' });
    expect(normalizeBookCategories({ b1: 'lead', b2: 'side' }, ['b1'])).toEqual({ b1: 'lead' });

    expect(normalizeBookTags({ b1: 'not-array' })).toBeUndefined();
    expect(normalizeBookTags({ b1: ['magic', ' ', 'pogo'], b2: ['cursed'], b3: [''], b4: [42] }, ['b1', 'b3', 'b4']))
      .toEqual({ b1: ['magic', 'pogo'] });
  });

  it('checks category and tag usage across main fields and book overrides', () => {
    const ch = { category: 'main', tags: ['magic'], bookCategories: { lc1: 'antagonist' }, bookTags: { lc2: ['tide'] } };
    expect(characterUsesCategory(ch, 'main')).toBeTrue();
    expect(characterUsesCategory(ch, 'antagonist')).toBeTrue();
    expect(characterUsesCategory(ch, 'mentor')).toBeFalse();
    expect(characterUsesTag(ch, 'magic')).toBeTrue();
    expect(characterUsesTag(ch, 'tide')).toBeTrue();
    expect(characterUsesTag({ category: '' }, 'cursed')).toBeFalse();
  });
});
