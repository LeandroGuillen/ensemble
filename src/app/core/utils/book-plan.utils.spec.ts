import {
  flattenOutline, focusTargetAtLine, formatPovLine, headingTrail, lineMarkers,
  manuscriptChapterCode, parseBookPlan, planFocusTargets, setChapterWhen,
} from './book-plan.utils';

const PLAN = [
  '# Setup', '## Valedín', '- Quiere salvar a su familia',
  '# Fase 1: El Prodigio', 'Los tres protagonistas son presentados.',
  '## 2010 - Llegando (T)', 'PoV: terom-id Terom Bardez', '- Lugar: el camino',
  '- Información oculta aquí:', '\t- Terom sospecha del Toque', '\t- Alidia miente', '- Terom añora la playa.',
  '## 2180 - Paseo por Nueva Alascar (D o R)', '### 1. Escapada', '- TODO: decidir la ruta',
  '```', '## not a heading', '```', '#### Detalle', '- RE-LECTURA: se ruboriza. OJO continuidad',
  '# Fase 2',
].join('\n');

describe('book-plan.utils', () => {
  const plan = parseBookPlan(PLAN);

  it('parses outline, numeric/letter chapters, PoV, ranges, fences, markers, lines, and frontmatter', () => {
    expect(plan.outline.map(h => h.title)).toEqual(['Setup', 'Fase 1: El Prodigio', 'Fase 2']);
    expect(plan.outline[0].children.map(h => [h.kind, h.title])).toEqual([['section', 'Valedín']]);
    const [llegando, paseo] = plan.outline[1].children;
    expect([llegando.kind, llegando.code, llegando.title, llegando.line, llegando.endLine]).toEqual(['chapter', '2010', 'Llegando', 5, 12]);
    expect(PLAN.slice(llegando.from, llegando.to).endsWith('- Terom añora la playa.\n')).toBeTrue();
    expect([plan.outline[2].endLine, plan.outline[2].to]).toEqual([21, PLAN.length]);

    const povLine = 'PoV: terom-id Terom Bardez';
    expect(llegando.pov).toEqual([{ characterId: 'terom-id', name: 'Terom Bardez', line: 6, from: PLAN.indexOf(povLine), to: PLAN.indexOf(povLine) + povLine.length }]);
    expect(plan.lines.some(l => l.text.startsWith('PoV:'))).toBeFalse();
    expect(paseo.children.map(h => [h.kind, h.title])).toEqual([['scene', '1. Escapada']]);
    expect(plan.lines.find(l => l.line === 18)?.text).toBe('#### Detalle');
    expect(llegando.markers).toEqual({ lugar: 1, oculto: 3 });
    expect(paseo.markers).toEqual({ todo: 1, relectura: 1, ojo: 1 });
    expect(plan.outline[1].markers).toEqual({ lugar: 1, oculto: 3, todo: 1, relectura: 1, ojo: 1 });
    expect(plan.lines.find(l => l.line === 14)).toEqual({ line: 14, text: 'TODO: decidir la ruta', chapterCode: '2180', headingTitle: '1. Escapada', markers: ['todo'] });
    expect(plan.lines.find(l => l.line === 4)?.chapterCode).toBeUndefined();

    const alpha = parseBookPlan('---\ntitle: x\n---\n## A1 - Mi cadáver (V)\nPoV: val Val\n### A2 - Escena\n- Nota\n## Apuntes - Intro');
    expect(alpha.chapters.map(c => [c.code, c.title])).toEqual([['A1', 'Mi cadáver']]);
    expect(alpha.lines[0].chapterCode).toBe('A1');
    expect(alpha.outline[1].kind).toBe('section');
  });

  it('formats PoV lines, matches whole-word markers, and extracts manuscript chapter codes', () => {
    expect(formatPovLine('abc', 'Reúl Bardez')).toBe('PoV: abc Reúl Bardez');
    expect(formatPovLine('abc', '')).toBe('PoV: abc');
    expect(lineMarkers('- TODO — poder')).toEqual(['todo']);
    expect(lineMarkers('- todos los candidatos')).toEqual([]);
    expect(lineMarkers('- Objetivo principal: x')).toEqual(['objetivo']);
    expect(lineMarkers('- un ojo de cristal')).toEqual([]);
    expect(manuscriptChapterCode('content/2180-paseo.typ')).toBe('2180');
    expect(manuscriptChapterCode('2103_el-plan.md')).toBe('2103');
    expect(manuscriptChapterCode('20100.typ')).toBe('20100');
    expect(manuscriptChapterCode('master.typ')).toBeNull();
  });

  it('computes focus targets, heading trails, and flattened outline', () => {
    const targets = planFocusTargets(plan);
    expect(targets.map(t => t.heading.title)).toEqual(['Setup', 'Valedín', 'Fase 1: El Prodigio', 'Llegando', 'Paseo por Nueva Alascar', 'Fase 2']);
    expect(PLAN.slice(targets[2].from, targets[2].to)).toBe('# Fase 1: El Prodigio\nLos tres protagonistas son presentados.\n');
    expect(focusTargetAtLine(targets, 4)?.heading.title).toBe('Fase 1: El Prodigio');
    expect(focusTargetAtLine(targets, 14)?.heading.code).toBe('2180');
    expect(focusTargetAtLine(planFocusTargets(parseBookPlan('intro\n# A')), 0)).toBeNull();
    expect(headingTrail(plan, 14).map(h => h.title)).toEqual(['Fase 1: El Prodigio', 'Paseo por Nueva Alascar', '1. Escapada']);
    expect(flattenOutline(plan).map(h => h.line)).toEqual([0, 1, 3, 5, 12, 13, 20]);
  });

  it('reads, sets, replaces, and removes When: lines', () => {
    const src = ['## 01 - Arrival', 'When: 330-03-03', 'PoV: mara Mara', '', 'Text', '## 02 - Gate', 'PoV: ilse Ilse', 'Body'].join('\n');
    const parsed = parseBookPlan(src);
    expect(parsed.chapters[0].when).toEqual({ text: '330-03-03', line: 1, from: 16, to: 31 });
    expect(parsed.chapters[1].when).toBeUndefined();
    expect(parsed.lines.map(l => l.text)).toEqual(['Text', 'Body']);

    expect(setChapterWhen(src, parsed.chapters[1], '330-03-04').split('\n').slice(5, 8))
      .toEqual(['## 02 - Gate', 'PoV: ilse Ilse', 'When: 330-03-04']);
    expect(setChapterWhen(src, parsed.chapters[0], '330-03-05 → 330-03-06').split('\n')[1]).toBe('When: 330-03-05 → 330-03-06');
    expect(setChapterWhen(src, parsed.chapters[0], '').split('\n').slice(0, 2)).toEqual(['## 01 - Arrival', 'PoV: mara Mara']);
  });
});
