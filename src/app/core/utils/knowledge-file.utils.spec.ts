import {
  buildKnowledgeNote,
  isKnowledgeNoteFile,
  knowledgePathInfo,
  parseKnowledgeFile,
  replaceKnowledgeBody,
  replaceKnowledgeFrontmatterName,
  replaceLeadingHeading,
  setKnowledgeBooks,
} from './knowledge-file.utils';

describe('knowledge-file.utils', () => {
  describe('path and type derivation', () => {
    it('derives type from the first folder, sub-path from deeper folders, and Other at root', () => {
      const root = knowledgePathInfo('glossary.md');
      expect(root.type).toBe('Other');
      expect(root.typeFolder).toBe('');
      expect(root.subPath).toBe('');

      const oneLevel = knowledgePathInfo('magic/wick-binding.md');
      expect(oneLevel.type).toBe('Magic');
      expect(oneLevel.typeFolder).toBe('magic');
      expect(oneLevel.subPath).toBe('');

      const deep = knowledgePathInfo('magic/rituals/candle-oath.md');
      expect(deep.type).toBe('Magic');
      expect(deep.typeFolder).toBe('magic');
      expect(deep.subPath).toBe('magic / rituals');
      expect(deep.folderPath).toBe('magic / rituals');
    });

    it('capitalises only the first letter of folder names and handles non-ASCII names', () => {
      const unicode = knowledgePathInfo('religión/época antigua/Códice del Alba.md');
      expect(unicode.type).toBe('Religión');
      expect(unicode.subPath).toBe('religión / época antigua');
      expect(unicode.stem).toBe('Códice del Alba');

      const cjk = knowledgePathInfo('魔法/炎の術.md');
      expect(cjk.type).toBe('魔法');
      expect(cjk.stem).toBe('炎の術');
    });
  });

  describe('name derivation', () => {
    it('prefers frontmatter name over heading and filename', () => {
      const raw = '---\nname: Wick Binding\n---\n\n# Other Heading\n\nBody.\n';
      const parsed = parseKnowledgeFile(raw, 'magic/wick-binding.md');
      expect(parsed.name).toBe('Wick Binding');
      expect(parsed.nameSource).toBe('frontmatter');
    });

    it('uses the first # heading when it is the first non-blank text in the file', () => {
      const raw = '\n\n# The Lantern Oath\n\nSome lore.\n';
      const parsed = parseKnowledgeFile(raw, 'magic/lantern-oath.md');
      expect(parsed.name).toBe('The Lantern Oath');
      expect(parsed.nameSource).toBe('heading');
    });

    it('falls back to the filename stem when a # heading is not the first text', () => {
      const afterParagraph = 'Intro line.\n\n# Later Heading\n';
      expect(parseKnowledgeFile(afterParagraph, 'magic/wick-binding.md').name).toBe('wick-binding');

      const subheadingFirst = '## Not H1\n# Later Heading\n';
      expect(parseKnowledgeFile(subheadingFirst, 'magic/Códice del Alba.md').name).toBe('Códice del Alba');
    });
  });

  describe('horizontal rules vs frontmatter', () => {
    it('does not treat a leading single --- horizontal rule as frontmatter', () => {
      const raw = '---\n\nA note starting with a rule.\n';
      const parsed = parseKnowledgeFile(raw, 'other.md');
      expect(parsed.hasFrontmatter).toBeFalse();
      expect(parsed.body).toBe(raw);
      expect(replaceKnowledgeBody(raw, '---\n\nEdited.\n')).toBe('---\n\nEdited.\n');
    });

    it('does not treat two --- horizontal rules surrounding prose, headings, or lists as frontmatter', () => {
      const prose = '---\nJust a paragraph between rules.\n---\nAfter.\n';
      expect(parseKnowledgeFile(prose, 'note.md').hasFrontmatter).toBeFalse();

      const heading = '---\n# Heading between rules\n---\nAfter.\n';
      expect(parseKnowledgeFile(heading, 'note.md').hasFrontmatter).toBeFalse();

      const list = '---\n- one\n- two\n---\nAfter.\n';
      expect(parseKnowledgeFile(list, 'note.md').hasFrontmatter).toBeFalse();

      const badYaml = '---\n: not: valid: [yaml\n---\nAfter.\n';
      expect(parseKnowledgeFile(badYaml, 'note.md').hasFrontmatter).toBeFalse();
    });

    it('prepends frontmatter cleanly above a leading --- rule when books are linked and restores on removal', () => {
      const original = '---\n\nHorizontal rule body.\n';
      const linked = setKnowledgeBooks(original, ['b1'], 'note.md');
      expect(linked).toBe('---\nbooks: [b1]\n---\n\n---\n\nHorizontal rule body.\n');
      expect(parseKnowledgeFile(linked, 'note.md').books).toEqual(['b1']);
      expect(setKnowledgeBooks(linked, [], 'note.md')).toBe(original);
    });
  });

  describe('lossless body edits, CRLF, and unknown frontmatter', () => {
    it('never adds frontmatter or changes LF/CRLF when editing a plain note', () => {
      const lf = '# Magic\n\nLine one.\nLine two.\n';
      expect(replaceKnowledgeBody(lf, '# Magic\n\nUpdated.\n')).toBe('# Magic\n\nUpdated.\n');

      const crlf = '# Magic\r\n\r\nLine one.\r\nLine two.\r\n';
      const updated = replaceKnowledgeBody(crlf, '# Magic\n\nUpdated.\nLine two.\n');
      expect(updated).toBe('# Magic\r\n\r\nUpdated.\r\nLine two.\r\n');
      expect(updated).not.toContain('---');
    });

    it('preserves unknown frontmatter, comments, quotes, and CRLF byte-for-byte when only body changes', () => {
      const fmBlock =
        '---\r\n' +
        '# Author comment kept verbatim\r\n' +
        'title: "Wick: Binding"\r\n' +
        'tags: [fire, \'salt\']\r\n' +
        'nested:\r\n' +
        '  keep: true\r\n' +
        '---\r\n' +
        '\r\n';
      const raw = fmBlock + 'Old body.\r\nSecond line.\r\n';

      const updated = replaceKnowledgeBody(raw, 'New body.\nSecond line.\n', 'magic/wick.md');
      expect(updated).toBe(fmBlock + 'New body.\r\nSecond line.\r\n');
    });

    it('preserves UTF-8 BOM on body edits and book edits', () => {
      const raw = '\uFEFFPlain note.\n';
      expect(replaceKnowledgeBody(raw, 'Edited.\n')).toBe('\uFEFFEdited.\n');
      const linked = setKnowledgeBooks(raw, ['lc1']);
      expect(linked).toBe('\uFEFF---\nbooks: [lc1]\n---\n\nPlain note.\n');
      expect(setKnowledgeBooks(linked, [])).toBe(raw);
    });
  });

  describe('setKnowledgeBooks', () => {
    it('creates frontmatter when linking books on a plain file and removes the block when last book is removed', () => {
      const plainCrlf = '# Wick binding\r\n\r\nCosts a memory.\r\n';
      const withBooks = setKnowledgeBooks(plainCrlf, ['b1', 'b2'], 'magic/wick.md');
      expect(withBooks).toBe(
        '---\r\nbooks: [b1, b2]\r\n---\r\n\r\n# Wick binding\r\n\r\nCosts a memory.\r\n'
      );

      const backToPlain = setKnowledgeBooks(withBooks, [], 'magic/wick.md');
      expect(backToPlain).toBe(plainCrlf);
    });

    it('touches no other frontmatter line when adding, replacing, or removing books', () => {
      const raw = [
        '---',
        '# Keep me',
        'author: "Mara"',
        'books:',
        '  - b1',
        '  - b2',
        'status: draft',
        '---',
        '',
        'Body line.',
        '',
      ].join('\n');

      const changed = setKnowledgeBooks(raw, ['b1', 'b3']);
      expect(changed).toBe(
        [
          '---',
          '# Keep me',
          'author: "Mara"',
          'books: [b1, b3]',
          'status: draft',
          '---',
          '',
          'Body line.',
          '',
        ].join('\n')
      );

      const removed = setKnowledgeBooks(changed, []);
      expect(removed).toBe(
        [
          '---',
          '# Keep me',
          'author: "Mara"',
          'status: draft',
          '---',
          '',
          'Body line.',
          '',
        ].join('\n')
      );
    });

    it('replaces zero-indent YAML list and multi-line flow list cleanly', () => {
      const zeroIndent = '---\nbooks:\n- b1\n- b2\nother: 1\n---\n\nText\n';
      expect(setKnowledgeBooks(zeroIndent, ['b3'])).toBe('---\nbooks: [b3]\nother: 1\n---\n\nText\n');

      const multiFlow = '---\nbooks: [\n  b1,\n  b2\n]\nother: 1\n---\n\nText\n';
      expect(setKnowledgeBooks(multiFlow, [])).toBe('---\nother: 1\n---\n\nText\n');
    });

    it('quotes special book ids safely and round-trips them', () => {
      const updated = setKnowledgeBooks('Body\n', ['book 1', 'true', '123', 'lc1']);
      expect(parseKnowledgeFile(updated, 'a.md').books).toEqual(['book 1', 'true', '123', 'lc1']);
    });
  });

  describe('name update helpers', () => {
    it('updates frontmatter name in place without touching other lines', () => {
      const raw = '---\ncustom: 1\nname: Old Name\n# keep\n---\n\nBody\n';
      expect(replaceKnowledgeFrontmatterName(raw, 'New Name')).toBe(
        '---\ncustom: 1\nname: New Name\n# keep\n---\n\nBody\n'
      );
    });

    it('updates leading # heading in place', () => {
      expect(replaceLeadingHeading('\n# Old\n\nBody', 'New')).toBe('\n# New\n\nBody');
    });
  });

  describe('isKnowledgeNoteFile exclusions', () => {
    const root = '/proj/worldbuilding';
    const owned = {
      directories: [
        '/proj/worldbuilding/locations',
        '/proj/houses',
        '/proj/worldbuilding/prompts',
        '/proj/characters',
        '/proj/characters/casts',
      ],
      files: ['/proj/worldbuilding/chronicle.md'],
    };

    it('accepts regular markdown files at any depth including non-ASCII paths', () => {
      expect(isKnowledgeNoteFile('magic/wick.md', '/proj/worldbuilding/magic/wick.md', root, owned)).toBeTrue();
      expect(
        isKnowledgeNoteFile(
          'religión/rituales/juramento.md',
          '/proj/worldbuilding/religión/rituales/juramento.md',
          root,
          owned
        )
      ).toBeTrue();
    });

    it('skips dotfiles, dotfolders, plot boards, chronicle, and owned folders inside Knowledge', () => {
      expect(isKnowledgeNoteFile('.obsidian/note.md', '/proj/worldbuilding/.obsidian/note.md', root, owned)).toBeFalse();
      expect(isKnowledgeNoteFile('magic/.hidden.md', '/proj/worldbuilding/magic/.hidden.md', root, owned)).toBeFalse();
      expect(isKnowledgeNoteFile('.ensemble-trash/a.md', '/proj/worldbuilding/.ensemble-trash/a.md', root, owned)).toBeFalse();
      expect(isKnowledgeNoteFile('board.pinboard.md', '/proj/worldbuilding/board.pinboard.md', root, owned)).toBeFalse();
      expect(isKnowledgeNoteFile('legacy.plotboard.md', '/proj/worldbuilding/legacy.plotboard.md', root, owned)).toBeFalse();
      expect(isKnowledgeNoteFile('chronicle.md', '/proj/worldbuilding/chronicle.md', root, owned)).toBeFalse();
      expect(isKnowledgeNoteFile('locations/_port.md', '/proj/worldbuilding/locations/_port.md', root, owned)).toBeFalse();
      expect(isKnowledgeNoteFile('prompts/a.md', '/proj/worldbuilding/prompts/a.md', root, owned)).toBeFalse();
    });

    it('does not skip knowledge notes when another folder wraps the knowledge folder', () => {
      const wrappingOwned = { directories: ['/proj'], files: [] };
      expect(
        isKnowledgeNoteFile('magic/wick.md', '/proj/worldbuilding/magic/wick.md', root, wrappingOwned)
      ).toBeTrue();
    });

    it('builds a full KnowledgeNote with normalized id', () => {
      const note = buildKnowledgeNote('# Wick Binding\n\nCostly.\n', 'magic\\rituals\\wick.md', '/p/magic/rituals/wick.md');
      expect(note.id).toBe('magic/rituals/wick.md');
      expect(note.name).toBe('Wick Binding');
      expect(note.type).toBe('Magic');
      expect(note.subPath).toBe('magic / rituals');
      expect(note.books).toEqual([]);
      expect(note.hasFrontmatter).toBeFalse();
    });
  });
});
