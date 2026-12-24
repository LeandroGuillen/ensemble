import {
  buildKnowledgeNote, isKnowledgeNoteFile, knowledgePathInfo, parseKnowledgeFile,
  replaceKnowledgeBody, replaceKnowledgeFrontmatterName, replaceLeadingHeading, setKnowledgeBooks,
} from './knowledge-file.utils';

describe('knowledge-file.utils', () => {
  it('derives path info, note metadata, and name priority (frontmatter > leading H1 > filename)', () => {
    expect(knowledgePathInfo('glossary.md')).toEqual(jasmine.objectContaining({ type: 'Other', typeFolder: '', subPath: '' }));
    expect(knowledgePathInfo('magic/wick-binding.md')).toEqual(jasmine.objectContaining({ type: 'Magic', typeFolder: 'magic', subPath: '' }));
    expect(knowledgePathInfo('religión/época antigua/Códice del Alba.md')).toEqual(jasmine.objectContaining({ type: 'Religión', subPath: 'religión / época antigua', stem: 'Códice del Alba' }));
    expect(knowledgePathInfo('魔法/炎の術.md')).toEqual(jasmine.objectContaining({ type: '魔法', stem: '炎の術' }));

    expect(parseKnowledgeFile('---\nname: Wick Binding\n---\n\n# Other\n', 'magic/wick.md')).toEqual(jasmine.objectContaining({ name: 'Wick Binding', nameSource: 'frontmatter' }));
    expect(parseKnowledgeFile('\n\n# The Lantern Oath\n\nLore.\n', 'magic/oath.md')).toEqual(jasmine.objectContaining({ name: 'The Lantern Oath', nameSource: 'heading' }));
    expect(parseKnowledgeFile('Intro.\n\n# Later\n', 'magic/wick-binding.md').name).toBe('wick-binding');
    expect(parseKnowledgeFile('## Not H1\n# Later\n', 'magic/Códice.md').name).toBe('Códice');

    expect(buildKnowledgeNote('# Wick\n\nCostly.\n', 'magic\\rituals\\wick.md', '/p/magic/rituals/wick.md')).toEqual(
      jasmine.objectContaining({ id: 'magic/rituals/wick.md', name: 'Wick', type: 'Magic', subPath: 'magic / rituals', books: [], hasFrontmatter: false })
    );
  });

  it('distinguishes horizontal rules from frontmatter and prepends/removes books cleanly', () => {
    for (const raw of [
      '---\n\nRule.\n', '---\nParagraph.\n---\nAfter.\n', '---\n# Heading\n---\nAfter.\n',
      '---\n- one\n- two\n---\nAfter.\n', '---\n: not: valid: [yaml\n---\nAfter.\n',
    ]) {
      expect(parseKnowledgeFile(raw, 'note.md').hasFrontmatter).withContext(raw).toBeFalse();
    }
    const rule = '---\n\nHorizontal rule body.\n';
    expect(replaceKnowledgeBody(rule, '---\n\nEdited.\n')).toBe('---\n\nEdited.\n');
    const linked = setKnowledgeBooks(rule, ['b1'], 'note.md');
    expect(linked).toBe('---\nbooks: [b1]\n---\n\n---\n\nHorizontal rule body.\n');
    expect(parseKnowledgeFile(linked, 'note.md').books).toEqual(['b1']);
    expect(setKnowledgeBooks(linked, [], 'note.md')).toBe(rule);
  });

  it('preserves unknown frontmatter, CRLF, and UTF-8 BOM verbatim on body and book edits', () => {
    const fm = '---\r\n# Comment\r\ntitle: "Wick: Binding"\r\ntags: [fire, \'salt\']\r\nnested:\r\n  keep: true\r\n---\r\n\r\n';
    expect(replaceKnowledgeBody(fm + 'Old.\r\nTwo.\r\n', 'New.\nTwo.\n', 'magic/wick.md')).toBe(fm + 'New.\r\nTwo.\r\n');
    expect(replaceKnowledgeBody('# Magic\r\n\r\nOne.\r\n', '# Magic\n\nTwo.\n')).toBe('# Magic\r\n\r\nTwo.\r\n');

    const bom = '\uFEFFPlain note.\n';
    expect(replaceKnowledgeBody(bom, 'Edited.\n')).toBe('\uFEFFEdited.\n');
    expect(setKnowledgeBooks(setKnowledgeBooks(bom, ['lc1']), [])).toBe(bom);
  });

  it('edits books and names in place across YAML list styles and special book IDs', () => {
    const plain = '# Wick\r\n\r\nBody.\r\n';
    const withBooks = setKnowledgeBooks(plain, ['b1', 'b2'], 'magic/wick.md');
    expect(withBooks).toBe('---\r\nbooks: [b1, b2]\r\n---\r\n\r\n# Wick\r\n\r\nBody.\r\n');
    expect(setKnowledgeBooks(withBooks, [], 'magic/wick.md')).toBe(plain);

    const block = '---\n# Keep\nauthor: "Mara"\nbooks:\n  - b1\n  - b2\nstatus: draft\n---\n\nBody.\n';
    expect(setKnowledgeBooks(block, ['b1', 'b3'])).toBe('---\n# Keep\nauthor: "Mara"\nbooks: [b1, b3]\nstatus: draft\n---\n\nBody.\n');
    expect(setKnowledgeBooks(setKnowledgeBooks(block, ['b1']), [])).toBe('---\n# Keep\nauthor: "Mara"\nstatus: draft\n---\n\nBody.\n');

    expect(setKnowledgeBooks('---\nbooks:\n- b1\nother: 1\n---\n\nText\n', ['b3'])).toBe('---\nbooks: [b3]\nother: 1\n---\n\nText\n');
    expect(setKnowledgeBooks('---\nbooks: [\n  b1,\n  b2\n]\nother: 1\n---\n\nText\n', [])).toBe('---\nother: 1\n---\n\nText\n');
    expect(parseKnowledgeFile(setKnowledgeBooks('Body\n', ['book 1', 'true', '123', 'lc1']), 'a.md').books).toEqual(['book 1', 'true', '123', 'lc1']);

    expect(replaceKnowledgeFrontmatterName('---\ncustom: 1\nname: Old\n# keep\n---\n\nBody\n', 'New'))
      .toBe('---\ncustom: 1\nname: New\n# keep\n---\n\nBody\n');
    expect(replaceLeadingHeading('\n# Old\n\nBody', 'New')).toBe('\n# New\n\nBody');
  });

  it('filters knowledge note files, excluding dotfiles, boards, chronicle, and owned folders', () => {
    const root = '/proj/worldbuilding';
    const owned = {
      directories: ['/proj/worldbuilding/locations', '/proj/worldbuilding/prompts', '/proj/houses'],
      files: ['/proj/worldbuilding/chronicle.md'],
    };
    expect(isKnowledgeNoteFile('religión/rituales/juramento.md', `${root}/religión/rituales/juramento.md`, root, owned)).toBeTrue();
    for (const rel of ['.obsidian/a.md', 'magic/.hidden.md', '.ensemble-trash/a.md', 'board.pinboard.md', 'legacy.plotboard.md', 'chronicle.md', 'locations/_port.md', 'prompts/a.md']) {
      expect(isKnowledgeNoteFile(rel, `${root}/${rel}`, root, owned)).withContext(rel).toBeFalse();
    }
    expect(isKnowledgeNoteFile('magic/wick.md', `${root}/magic/wick.md`, root, { directories: ['/proj'], files: [] })).toBeTrue();
  });
});
