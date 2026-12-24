import { PromptFile } from '../../core/interfaces/prompt.interface';
import { PromptEditorComponent } from './components/prompt-editor/prompt-editor.component';
import { buildPromptTree, matchesPromptSearch, PromptsComponent } from './prompts.component';

const file = (relativePath: string, prompt = ''): PromptFile => {
  const slash = relativePath.lastIndexOf('/');
  return {
    relativePath, filePath: `/vault/prompts/${relativePath}`,
    name: relativePath.slice(slash + 1).replace(/\.md$/, ''),
    folder: slash === -1 ? '' : relativePath.slice(0, slash),
    characters: [], locations: [], tags: ['pony'], extra: {},
    sections: [{ name: '', notes: '', prompt, negative: null, images: [] }],
  };
};

describe('Prompts helpers and deleted link labels', () => {
  it('builds a sorted folder tree and matches search terms across name, tags, and prompt text', () => {
    const tree = buildPromptTree([file('scenes/n26/2105.md'), file('characters/Reul.md'), file('characters/Dessir.md'), file('llm.md')]);
    expect(tree.total).toBe(4);
    expect(tree.files.map(f => f.name)).toEqual(['llm']);
    expect(tree.folders.map(f => [f.path, f.total])).toEqual([['characters', 2], ['scenes', 1]]);
    expect(tree.folders[0].files.map(f => f.name)).toEqual(['Dessir', 'Reul']);
    expect(tree.folders[1].folders[0].path).toBe('scenes/n26');

    const elf = file('characters/Dessir.md', '1woman, pointy ears, blonde');
    expect(matchesPromptSearch(elf, 'pointy ears')).toBeTrue();
    expect(matchesPromptSearch(elf, 'DESSIR pony')).toBeTrue();
    expect(matchesPromptSearch(elf, 'pointy beard')).toBeFalse();
    expect(matchesPromptSearch(elf, '   ')).toBeTrue();
  });

  it('shows deleted record names in editor chips and prompt cards with fallbacks for unknown IDs', () => {
    const deleted: Record<string, Record<string, string>> = {
      characters: { 'mara-vell': 'Mara Vell' }, locations: { 'grey-harbor': 'Grey Harbor' },
    };
    const promptService = { deletedName: (field: string, id: string) => deleted[field]?.[id] ?? null };
    const ben = { id: 'ben', name: 'Ben' };
    const lighthouse = { id: 'lighthouse', name: 'Lighthouse' };

    const editor = Object.create(PromptEditorComponent.prototype) as PromptEditorComponent;
    Object.assign(editor, { promptService, characters: [ben], locations: [lighthouse] });
    expect(editor.characterName('ben')).toBe('Ben');
    expect(editor.characterName('mara-vell')).toBe('Mara Vell (deleted)');
    expect(editor.isMissingCharacter('mara-vell')).toBeTrue();
    expect(editor.locationName('grey-harbor')).toBe('Grey Harbor (deleted)');
    expect(editor.characterName('ghost')).toBe('Missing character');
    expect(editor.locationName('nowhere')).toBe('Missing location');

    const page = Object.create(PromptsComponent.prototype) as PromptsComponent;
    Object.assign(page, { promptService, linkTargets: [ben], locations: [lighthouse] });
    expect(page.linkNames({ ...file('places/Grey Harbor.md'), characters: ['ben', 'mara-vell', 'ghost'], locations: ['grey-harbor', 'lighthouse'] }))
      .toEqual(['Ben', 'Mara Vell (deleted)', 'Grey Harbor (deleted)', 'Lighthouse']);
  });
});
