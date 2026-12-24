import {
  parsePromptBody, parsePromptFile, promptCoverImage, promptVariants,
  sectionsFromCharacterPrompts, serializePromptBody, serializePromptFile,
} from './prompt-file.utils';

describe('prompt-file.utils', () => {
  const sample = [
    '---', 'characters:', '  - m0k3r5abc123', 'tags: [pony]', 'seed: 4160514817', '---', '',
    'Base look for Dessir.', '', '```prompt', '1woman, solo, (long blonde braids)+', '```',
    '```negative', 'child', '```', '![[img/dessir/a.png]] ![[img/dessir/b.png|300]]', '',
    '## with clothes', '', '```prompt', '1woman, white buttoned shirt', '```', '![[img/dessir/c.png]]', '',
  ].join('\n');

  const section = (name: string, notes: string, prompt: string | null = null) =>
    ({ name, notes, prompt, negative: null as string | null, images: [] as string[] });
  const fileWith = (sections: ReturnType<typeof section>[]) => ({
    characters: [], locations: [], tags: [],
    created: '2026-11-08T10:00:00Z', modified: '2026-11-08T10:00:00Z', extra: {}, sections,
  });

  it('parses, round-trips, and extracts cover images and variants', () => {
    const data = parsePromptFile(sample);
    expect(data.characters).toEqual(['m0k3r5abc123']);
    expect(data.tags).toEqual(['pony']);
    expect(data.extra).toEqual({ seed: 4160514817 });
    expect(data.sections[0]).toEqual(jasmine.objectContaining({
      name: '', notes: 'Base look for Dessir.', prompt: '1woman, solo, (long blonde braids)+',
      negative: 'child', images: ['img/dessir/a.png', 'img/dessir/b.png'],
    }));
    expect(data.sections[1]).toEqual(jasmine.objectContaining({
      name: 'with clothes', prompt: '1woman, white buttoned shirt', negative: null, images: ['img/dessir/c.png'],
    }));
    expect(parsePromptFile(serializePromptFile(data))).toEqual(data);
    expect(promptCoverImage(data)).toBe('img/dessir/a.png');
    expect(promptVariants(data).map(s => s.name)).toEqual(['', 'with clothes']);

    const plain = parsePromptFile('Just some text\n');
    expect(plain.sections[0].notes).toBe('Just some text');
    expect(promptVariants(plain)).toEqual([]);
  });

  it('round-trips tricky notes (headings, indents, fences, escapes, blank lines, embeds)', () => {
    const trickyNotes = [
      'Lighting notes.\n\n## Golden hour\nWarm rim light.',
      '##\n## Closed ##\n\\## already escaped\n\\\\## twice',
      '```text\n## inside a fence\n```\n### deeper\n ## indented',
      '\t## Golden hour\nWarm rim light.',
      '   ##Golden hour',
      '    ```prompt\n    indented code\n    ```',
      '```\n## Golden hour',
      '~~~text\n## Golden hour',
      '```prompt\nnot the prompt\n```',
      '```negative\nnot the negative\n```',
      '````\n```\n## Golden hour',
      '\n\nA\n\nB\n\n',
      '  \nA\n\t',
      '\\\n![[img/a.png]]\n\\![[img/b.png]]\n\\',
    ];
    for (const notes of trickyNotes) {
      const data = fileWith([
        section('', notes, 'main prompt'),
        { ...section('Keeper portrait C#', notes, 'keeper'), negative: 'bad', images: ['img/k.png'] },
      ]);
      const raw = serializePromptFile(data);
      const again = parsePromptFile(raw);
      expect(again).withContext(JSON.stringify(notes)).toEqual(data);
      expect(serializePromptFile(again)).withContext(JSON.stringify(notes)).toBe(raw);
    }
  });

  it('round-trips variant names with #, whitespace, and entity look-alikes, plus hand-written variants', () => {
    const names = [
      'Keeper portrait C#', 'C##', '#1 pick', '# tagged #', '#', '##',
      ' Keeper portrait C# ', '  two spaces  ', '\tTabbed\t', ' ', '\u00a0nbsp\u3000',
      '&#32;literal&#32;', '&amp;#32;x&amp;amp;#9;', 'Fish &amp; chips', 'Tom & Jerry', '&', '&#;',
    ];
    const data = fileWith([section('', 'Main notes.'), ...names.map(n => section(n, '', 'x'))]);
    const raw = serializePromptFile(data);
    expect(raw).toContain('## Keeper portrait C# #');
    const again = parsePromptFile(raw);
    expect(again).toEqual(data);
    expect(serializePromptFile(again)).toBe(raw);

    for (const eol of ['\n', '\r\n']) {
      const hand = ['---', 'tags: [pony]', '---', '', '', '## First', '```prompt', 'a', '```', '##Second ##', '## Third #  ', '## Fish &amp; chips', '##'].join(eol);
      expect(parsePromptFile(hand).sections.map(s => s.name)).toEqual(['', 'First', 'Second', 'Third', 'Fish &amp; chips', '']);
    }
  });

  it('handles code fence edge cases and legacy character prompt conversion', () => {
    const other = parsePromptBody('### Settings\n```json\n{"steps": 30}\n```\n## v2\n```prompt\nx\n```');
    expect(other[0].notes).toBe('### Settings\n```json\n{"steps": 30}\n```');
    expect(other[1].prompt).toBe('x');

    expect(parsePromptBody('```prompt\n## not a heading\n```')[0].prompt).toBe('## not a heading');
    expect(parsePromptBody('```prompt\nhalf written')[0]).toEqual(jasmine.objectContaining({ prompt: null, notes: '```prompt\nhalf written' }));

    const fenced = serializePromptBody([section('', '', 'Use ``` to fence code')]);
    expect(fenced).toContain('````prompt');
    expect(parsePromptBody(fenced)[0].prompt).toBe('Use ``` to fence code');

    expect(sectionsFromCharacterPrompts([
      { name: '', positive: 'a', negative: 'child' },
      { name: 'with clothes', positive: 'b', negative: '' },
    ]).map(s => [s.name, s.prompt, s.negative])).toEqual([['', 'a', 'child'], ['with clothes', 'b', null]]);
    expect(sectionsFromCharacterPrompts([{ name: 'base', positive: 'a', negative: '' }]).map(s => [s.name, s.prompt]))
      .toEqual([['', null], ['base', 'a']]);
  });
});
