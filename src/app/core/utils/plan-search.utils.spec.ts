import { parseBookPlan } from './book-plan.utils';
import { foldForSearch, searchPlan } from './plan-search.utils';

const PLAN = [
  '# Fase 4: El precio',
  '## 2180 - Paseo por Nueva Alascar (D)',
  'PoV: dessir Dessir Galsea',
  '### 3. El Balneario de Selmo',
  '- Valedín besa el velo. Ceyda se quita el velo.',
  '- RE-LECTURA: esconde sus pies blancos.',
  '## 2185 - Él está aquí (V)',
  'PoV: valedin Valedín Tundal',
  '- TODO — poder de Ceyda: ¿qué autoridad tiene?',
  '- Información oculta aquí:',
  '\t- La Pestaña del Rey',
  '## 2190 - El Balneario (D o R)',
  '- Reúl reconoce a MdH.',
].join('\n');

const characters = [
  { id: 'ceyda', name: 'Ceyda Ojo', aliases: ['La Pestaña del Rey'] },
  { id: 'reul', name: 'Reúl Bardez' },
];

describe('plan-search.utils', () => {
  const plan = parseBookPlan(PLAN);
  const lines = (q: string) => searchPlan(plan, q, characters).flatMap(g => g.items.map(i => i.line));

  it('searches chapters, words, markers, @characters, combined queries, and highlights matches', () => {
    expect(lines('')).toEqual([1, 6, 11]);
    expect(lines('218')).toEqual([1, 6]);
    expect(searchPlan(plan, '2185', characters)[0]).toEqual(
      jasmine.objectContaining({ title: 'Él está aquí', code: '2185', pov: [jasmine.objectContaining({ characterId: 'valedin' })] })
    );
    expect(lines('balneario')).toEqual([3, 11]);
    expect(lines('reul')).toEqual([12]);
    expect(lines('velo ceyda')).toEqual([4]);
    expect(lines('!todo')).toEqual([8]);
    expect(lines('!oc')).toEqual([9, 10]);
    expect(lines('!rel pies')).toEqual([5]);
    expect(lines('!nope')).toEqual([]);
    expect(lines('@ceyda')).toEqual([4, 8, 10]);
    expect(lines('@ceyda !todo')).toEqual([8]);
    expect(lines('@reú')).toEqual([12]);
    expect(lines('@mdh')).toEqual([12]);
    expect(lines('2185 @ceyda')).toEqual([8, 10]);

    const item = searchPlan(plan, 'velo', characters)[0].items[0];
    expect(item.highlights.map(([from, to]) => item.text.slice(from, to))).toEqual(['velo', 'velo']);
    expect(foldForSearch('Él está aquí, Reúl')).toBe('el esta aqui, reul');
  });
});
