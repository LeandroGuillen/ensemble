import type { CharacterCollection } from '../../core/services/character-filter.service';

export function peopleCollection(params: { get(key: string): string | null }): CharacterCollection {
  if (params.get('drawer') === 'true') return 'drawer';
  if (params.get('lore') === 'true') return 'lore';
  return 'characters';
}

export function scopeFilterCollection(url: string): CharacterCollection {
  const [path, query] = url.split('#')[0].split('?');
  return path === '/characters' ? peopleCollection(new URLSearchParams(query)) : 'characters';
}
