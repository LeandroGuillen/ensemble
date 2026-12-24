import { scanPlanCharacterLinks, PlanLinkCharacter } from './plan-character-links.utils';

const mara: PlanLinkCharacter = { id: 'm', name: 'Mara Vell', aliases: ['Mav'], target: 'Mara Vell' };
const ben: PlanLinkCharacter = { id: 'b', name: 'Ben', target: 'Ben' };

describe('plan-character-links.utils', () => {
  it('links names, aliases, special/Unicode targets idempotently while skipping protected syntax', () => {
    const basic = scanPlanCharacterLinks('Mara Vell greets Mav. mara vell, Mavery, éMav and Mavé stay.', [mara]);
    expect(basic.text).toBe('[[Mara Vell]] greets [[Mara Vell|Mav]]. mara vell, Mavery, éMav and Mavé stay.');
    expect(basic.count).toBe(2);

    const special = scanPlanCharacterLinks('Unit #7 meets A+B and José.', [
      { id: 'u', name: 'Unit #7', aliases: ['A+B'], target: 'characters/unit/unit' },
      { id: 'j', name: 'José', target: 'José' },
    ]);
    expect(special.text).toBe('[[characters/unit/unit|Unit #7]] meets [[characters/unit/unit|A+B]] and [[José]].');

    const longest = [mara, { id: 's', name: 'Mara', target: 'characters/mara/mara' }];
    const linked = scanPlanCharacterLinks('Mara Vell and Mav', longest);
    expect(linked.text).toBe('[[Mara Vell]] and [[Mara Vell|Mav]]');
    expect(scanPlanCharacterLinks(linked.text, longest).count).toBe(0);

    const protectedText = '---\nname: Ben\n---\n# Ben\n## 2180 - Ben\nPoV: b Ben\nWhen: Ben\nBen\n===\n`Ben` [[Ben]] [[Ben|Ben]] ![[Ben]] [Ben](Ben)\n```md\nBen\n```\n<!-- Ben -->\n%% Ben %%\n- Información oculta aquí:\n  - Ben\n- TODO Ben\nBen';
    expect(scanPlanCharacterLinks(protectedText, [ben])).toEqual(jasmine.objectContaining({ text: protectedText.slice(0, -3) + '[[Ben]]', count: 1 }));
  });

  it('reports shared names, identical names, first-name suggestions, and location/House collisions', () => {
    const other = { id: 'x', name: 'Mara Stone', aliases: ['Mav', 'Ben'], target: 'characters/x/x' };
    const shared = scanPlanCharacterLinks('## 2180 - Arrival\nMara meets Mav and Ben.', [mara, ben, other]);
    expect(shared.count).toBe(0);
    expect(shared.ambiguous.map(a => a.mention)).toEqual(['Mara', 'Mav', 'Ben']);
    expect(shared.ambiguous[0]).toEqual(jasmine.objectContaining({ chapter: '2180 - Arrival', line: 1, candidates: ['Mara Vell', 'Mara Stone'] }));

    expect(scanPlanCharacterLinks('Ben', [ben, { ...ben, id: 'other', target: 'characters/other/other' }]).ambiguous[0].candidates)
      .toEqual(['Ben (b)', 'Ben (other)']);

    const first = scanPlanCharacterLinks('Mara meets Mara Vell.', [mara]);
    expect(first.text).toBe('Mara meets [[Mara Vell]].');
    expect(first.ambiguous[0]).toEqual(jasmine.objectContaining({ mention: 'Mara', selected: false, change: { from: 0, to: 4, insert: '[[Mara Vell|Mara]]' } }));

    const locCollision = scanPlanCharacterLinks('Ben Will Rose', [ben, { id: 'w', name: 'Will', target: 'Will' }, { id: 'h', name: 'Rose', target: 'Rose' }], ['Ben', 'Rose']);
    expect(locCollision.count).toBe(0);
    expect(locCollision.ambiguous.length).toBe(1);
    expect(locCollision.ambiguous[0].reason).toContain('Location or House');
  });

  it('never links or suggests stop words/common words alone while linking full names containing them', () => {
    for (const first of ['The', 'A', 'An', 'El', 'La', 'Los', 'Las', 'Un', 'Una', 'De', 'Will', 'Rose']) {
      const name = `${first} Keeper`;
      const scan = scanPlanCharacterLinks(`${first} waits. ${name} arrives.`, [
        { id: 'k', name, aliases: [first], target: name },
        { id: 'word', name: first, target: first },
      ]);
      expect(scan.text).toBe(`${first} waits. [[${name}]] arrives.`);
      expect(scan.ambiguous).toEqual([]);
    }
  });
});
