'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, buildSync } = require('esbuild');
const yaml = require('js-yaml');
const picomatch = require('picomatch');

const repo = path.resolve(__dirname, '..');
const root = path.join(repo, 'examples/demo-project');
const esm = (file) => import('data:text/javascript;base64,' + Buffer.from(
  buildSync({ entryPoints: [path.join(repo, file)], bundle: true, platform: 'node', format: 'esm', write: false }).outputFiles[0].text
).toString('base64'));

const plotBoardService = build({
  entryPoints: [path.join(repo, 'src/app/core/services/plot-board.service.ts')],
  bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'error',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /^@angular\// }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onResolve({ filter: /\.service$/ }, (a) => (a.importer.endsWith('plot-board.service.ts') ? { path: a.path, namespace: 'stub' } : undefined));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'js', contents: 'export const Injectable = () => c => c; export class ElectronService {} export class ProjectService {} export class LoggingService {}' }));
  } }],
}).then((r) => { const m = { exports: {} }; new Function('module', 'exports', 'require', r.outputFiles[0].text)(m, m.exports, require); return Object.create(m.exports.PlotBoardService.prototype); });

const forbidden = ['StarCraft', 'Warcraft', 'Apple', 'Windows XP', 'Windows 95', 'Windows 11', 'Microsoft Windows', 'Microsoft', 'MS-DOS', 'MSDOS', 'Mac OS', 'Macintosh', 'Blizzard', 'Nintendo', 'Pokémon', 'Pokemon', 'Harry Potter', 'Dragon Ball', 'Disney', 'OpenAI', 'ChatGPT', 'Midjourney', 'Stable Diffusion'];
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const scan = (folder, glob) => { const m = picomatch(glob, { dot: true }); return files(path.join(root, folder)).filter((f) => !f.includes('.ensemble-trash') && m(path.basename(f))); };
const read = (file) => fs.readFileSync(file, 'utf8');
const parse = (file) => {
  const raw = read(file), match = raw.match(/^---\n([\s\S]*?)\n---\n/);
  return { file, raw, fm: match ? yaml.load(match[1]) : {}, body: match ? raw.slice(match[0].length) : raw };
};
function ids(items, label) {
  const values = items.map((e) => e.id);
  for (const id of values) assert.ok(typeof id === 'string' && id.trim(), `${label}: missing ID`);
  assert.equal(new Set(values).size, values.length, `${label}: duplicate IDs`);
  return new Set(values);
}
function references(values, valid, label) {
  assert.ok(Array.isArray(values), `${label}: expected list`);
  for (const v of values) assert.ok(valid.has(v), `${label}: dangling ID ${v}`);
}
function image(ref, local) {
  assert.equal(typeof ref, 'string');
  const raw = ref.replace(/^\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/, '$1');
  const full = path.resolve(raw.includes('/') ? root : path.dirname(local), raw);
  assert.ok(full.startsWith(root + path.sep) && fs.existsSync(full), `Missing/outside image: ${ref}`);
  assert.match(full, /\.(png|webp|jpe?g)$/i);
}

test('Lantern Coast demo has valid canonical data, prompts, wiki links, and plan links', async () => {
  const [
    { resolveWikiLinkTarget },
    { parseCharacterMainFileLocation },
    { reconcileCastPinboard },
    { parsePromptFile, serializePromptFile, promptVariants },
    { scanPlanCharacterLinks },
    { normalizeAliases },
    plotBoards,
  ] = await Promise.all([
    esm('src/app/core/utils/wiki-links.utils.ts'),
    esm('src/app/core/utils/character-path.utils.ts'),
    esm('src/app/core/utils/cast-pinboard.utils.ts'),
    esm('src/app/core/utils/prompt-file.utils.ts'),
    esm('src/app/core/utils/plan-character-links.utils.ts'),
    esm('src/app/core/utils/character-alias.utils.ts'),
    plotBoardService,
  ]);

  const all = files(root), markdown = all.filter((f) => f.endsWith('.md')).map(parse);
  for (const file of all.filter((f) => /\.(md|json)$/.test(f))) {
    const text = read(file);
    for (const brand of forbidden) assert.ok(!new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text), `${file}: ${brand}`);
    assert.doesNotMatch(text, /\bWindows\b/, `${file}: Windows`);
    assert.doesNotMatch(text, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, `${file}: email`);
  }

  const project = JSON.parse(read(path.join(root, 'ensemble.json')));
  assert.equal(read(path.join(root, 'ensemble.json')), JSON.stringify(project, null, 2));
  assert.equal(project.projectName, 'The Lantern Coast');
  assert.equal(project.settings.theme, 'blue-gold'); assert.equal(project.settings.skin, 'classic');
  assert.deepEqual(project.settings.characterStyles, [{ id: 'default', name: 'Default' }]);
  assert.deepEqual(project.categories.map((c) => c.id), ['main-character', 'supporting', 'antagonist', 'minor']);
  assert.equal(project.tags.length, 6); assert.equal(project.books.length, 2); assert.equal(project.series.length, 1);

  const bookIds = ids(project.books, 'books'), seriesIds = ids(project.series, 'series');
  const categoryIds = ids(project.categories, 'categories'), tagIds = ids(project.tags, 'tags');
  const chars = scan('characters', '*.md').filter((f) => parseCharacterMainFileLocation(path.relative(path.join(root, 'characters'), f).replaceAll(path.sep, '/'))).map(parse);
  const locations = scan('locations', '_*.md').map(parse);
  const houses = scan('houses', '*.md').map(parse).filter((m) => m.fm.type === 'house');
  const active = chars.filter((m) => !m.fm.lore && !m.file.includes('/@drafts/'));
  assert.equal(active.length, 10); assert.equal(chars.filter((m) => m.fm.lore).length, 2); assert.equal(chars.filter((m) => m.file.includes('/@drafts/')).length, 1);
  assert.equal(locations.length, 6); assert.equal(houses.length, 2);
  assert.deepEqual(new Set(locations.map((m) => m.fm.type)), new Set(['region', 'settlement', 'district', 'building', 'natural-feature', 'plane']));

  ids([...chars, ...locations, ...houses].map((m) => m.fm), 'frontmatter');
  const charIds = new Set(chars.map((m) => m.fm.id)), locIds = new Set(locations.map((m) => m.fm.id));

  for (const m of chars) {
    assert.ok(!Object.hasOwn(m.fm, 'prompts'), `${m.file}: legacy prompts`);
    if (m.fm.books) references(m.fm.books, bookIds, m.file);
    for (const ref of Object.values(m.fm.thumbnails || {})) image(ref, m.file);
  }
  for (const m of active) {
    references(m.fm.books, bookIds, m.file); references([m.fm.category], categoryIds, m.file); references(m.fm.tags, tagIds, m.file);
    assert.ok(m.fm.thumbnails?.default, `${m.file}: missing portrait`);
    for (const [book, cat] of Object.entries(m.fm.bookCategories || {})) { references([book], bookIds, m.file); references([cat], categoryIds, m.file); }
    for (const [book, tags] of Object.entries(m.fm.bookTags || {})) { references([book], bookIds, m.file); references(tags, tagIds, m.file); }
    for (const [book, map] of Object.entries(m.fm.bookThumbnails || {})) { references([book], bookIds, m.file); for (const ref of Object.values(map)) { image(ref, m.file); assert.notEqual(ref, m.fm.thumbnails.default); } }
  }
  assert.ok(active.some((m) => Array.isArray(m.fm.aliases)) && active.some((m) => typeof m.fm.aliases === 'string'));
  for (const field of ['bookCategories', 'bookTags', 'bookThumbnails']) assert.ok(active.some((m) => Object.keys(m.fm[field] || {}).length), field);
  assert.ok(active.filter((m) => project.books.every((b) => fs.existsSync(m.file.replace(/\.md$/, `.${b.code}.md`)))).length >= 3);
  for (const m of locations) { references(m.fm.books, bookIds, m.file); assert.ok(m.fm.thumbnail); image(m.fm.thumbnail, m.file); }

  let joint = false, interrupted = false;
  for (const m of houses) {
    const h = m.fm;
    references(h.characterIds, charIds, m.file); references([h.seatId], locIds, m.file); image(h.thumbnail, m.file);
    const reignIds = ids(h.leadership, m.file);
    if (h.currentLeadershipId) references([h.currentLeadershipId], reignIds, m.file);
    const seen = new Set(); let prior = new Set();
    for (const reign of h.leadership) {
      references(reign.characterIds, new Set(h.characterIds), m.file); references(reign.books, bookIds, m.file);
      joint ||= reign.characterIds.length > 1;
      for (const id of reign.characterIds) { if (seen.has(id) && !prior.has(id)) interrupted = true; seen.add(id); }
      prior = new Set(reign.characterIds);
    }
  }
  assert.ok(joint && interrupted); assert.equal(houses.filter((m) => m.fm.currentLeadershipId).length, 1);
  assert.ok(houses[0].fm.characterIds.some((id) => houses[1].fm.characterIds.includes(id)));

  for (const b of project.books) { references(b.povCharacterIds, charIds, b.id); references([b.seriesId], seriesIds, b.id); if (b.plan) assert.ok(fs.existsSync(path.join(root, b.plan.path))); }
  assert.equal(project.books.find((b) => b.id === 'lc1').status, 'published');
  assert.ok(!project.books.find((b) => b.id === 'lc1').isbn);
  assert.equal(project.books.find((b) => b.id === 'lc2').status, 'in-progress');

  const boardIds = ids(project.pinboards, 'pinboards'); assert.equal(project.pinboards.length, 2);
  references([project.lastSession.lastPinboardId], boardIds, 'lastSession');
  for (const board of project.pinboards) {
    references(board.nodes.map((n) => n.id), charIds, board.id);
    const nodeIds = ids(board.nodes, board.id); ids(board.edges, board.id);
    for (const e of board.edges) { references([e.source, e.target], nodeIds, board.id); assert.ok(e.label && e.color); }
  }

  const castsJson = read(path.join(root, 'characters/casts/casts.json')), castIndex = JSON.parse(castsJson);
  assert.equal(castsJson, JSON.stringify(castIndex, null, 2)); assert.equal(castIndex.version, 1); assert.equal(castIndex.casts.length, 2);
  ids(castIndex.casts, 'casts');
  const castFolders = fs.readdirSync(path.join(root, 'characters/casts'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(root, 'characters/casts', e.name));
  assert.equal(castFolders.length, castIndex.casts.length);
  for (const cast of castIndex.casts) {
    references(cast.characterIds, charIds, cast.name); references([cast.pinboardId], boardIds, cast.name);
    const folder = castFolders.find((f) => fs.existsSync(path.join(f, '.castid')) && read(path.join(f, '.castid')) === cast.id);
    assert.ok(folder && read(path.join(folder, 'description.md')).trim());
    const board = project.pinboards.find((b) => b.id === cast.pinboardId);
    assert.equal(JSON.stringify(reconcileCastPinboard(cast, board)), JSON.stringify(board));
  }
  for (const board of project.pinboards) assert.ok(castIndex.casts.some((c) => c.pinboardId === board.id));

  const plot = parse(path.join(root, 'lantern-coast.pinboard.md'));
  assert.equal(plot.raw, plotBoards.generateFile(plotBoards.parseFile(plot.raw)));
  assert.equal(plot.fm.threads.length, 3); assert.equal(plotBoards.parseFile(plot.raw).rows.length, 6); assert.ok(Object.keys(plot.fm.cellMeta).length >= 2);
  const threadIds = ids(plot.fm.threads, 'plot threads');
  for (const t of plot.fm.threads) references(t.characters, charIds, t.name);
  for (const [row, cells] of Object.entries(plot.fm.cellMeta)) { assert.ok(Number(row) < 6); references(Object.keys(cells), threadIds, 'cellMeta'); }
  assert.equal(plot.body.trim().split('\n').length, 8);

  const plan = read(path.join(root, 'books/lc2/lc2.plan.md'));
  assert.equal([...plan.matchAll(/^## \S+ - /gm)].length, 6);
  for (const pov of plan.matchAll(/^PoV:\s+(\S+)\s+(.+)$/gm)) { references([pov[1]], charIds, 'PoV'); assert.equal(chars.find((m) => m.fm.id === pov[1]).fm.name, pov[2]); }
  assert.equal([...plan.matchAll(/^PoV:/gm)].length, 6); assert.match(plan, /^### /m); assert.match(plan, /TODO/);

  const collections = [['characters', chars.filter((m) => !m.file.includes('/@drafts/'))], ['locations', locations], ['houses', houses]]
    .map(([folder, records]) => ({ folder, route: folder, singular: folder, targets: records.map((m) => ({ ...m.fm, relativePath: path.relative(path.join(root, folder), m.file).replaceAll(path.sep, '/') })) }));
  for (const m of markdown) for (const match of m.body.matchAll(/(?<!!)\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g)) {
    assert.equal(resolveWikiLinkTarget(match[1], collections).state, 'resolved', `${path.relative(root, m.file)}: [[${match[1]}]]`);
  }
  for (const alias of ['Gull', 'The Lamplighter']) assert.equal(resolveWikiLinkTarget(alias, collections).state, 'resolved');

  const prompts = scan(project.settings.promptsFolder || 'prompts', '*.md').map((file) => {
    const raw = read(file), data = parsePromptFile(raw);
    assert.equal(serializePromptFile(data), raw, file);
    references(data.characters, charIds, file); references(data.locations, locIds, file);
    return { file, data };
  });
  const mara = chars.find((c) => c.fm.name === 'Mara Vell');
  const linked = prompts.filter((p) => p.data.characters.includes(mara.fm.id));
  assert.equal(linked.length, 1);
  assert.equal(path.relative(root, linked[0].file).replaceAll(path.sep, '/'), 'prompts/characters/Mara Vell.md');
  assert.deepEqual(promptVariants(linked[0].data).map(({ name, prompt, negative }) => ({ name, prompt, negative })), [{
    name: 'Keeper portrait', prompt: 'Illustrated maritime fantasy keeper, blue coat, gold lantern, sea mist', negative: 'Text, logos, modern objects',
  }]);

  const planChars = active.map((m) => ({ ...m.fm, aliases: normalizeAliases(m.fm.aliases), target: m.fm.name }));
  const otherNames = [...locations, ...houses].map((m) => m.fm.name);
  for (const book of project.books) {
    const text = read(path.join(root, book.plan.path));
    const result = scanPlanCharacterLinks(text, planChars, otherNames);
    assert.ok(!result.ambiguous.some((m) => m.mention === 'The') && !result.changes.some((m) => m.insert.endsWith('|The]]')));
    const withPilot = scanPlanCharacterLinks(text + '\nThe Grey Pilot arrives.\n', planChars, otherNames);
    assert.ok(withPilot.text.endsWith('\n[[The Grey Pilot]] arrives.\n') && !withPilot.ambiguous.some((m) => m.mention === 'The'));
  }

  assert.equal(all.filter((f) => f.endsWith('.webp')).length, 19);
  assert.ok(all.reduce((n, f) => n + fs.statSync(f).size, 0) < 2.5 * 1024 * 1024);
  assert.ok(!all.some((f) => f.includes('.ensemble-trash')));
});

test('electron-builder file filters exclude every demo file while keeping main.js', () => {
  const { getFileMatchers } = require('app-builder-lib/out/fileMatcher');
  const config = JSON.parse(read(path.join(repo, 'package.json'))).build;
  const matchers = getFileMatchers(config, 'files', '/tmp/ensemble-demo-package-filter', {
    defaultSrc: repo, globalOutDir: path.join(repo, 'release'), customBuildOptions: {}, macroExpander: (v) => v,
  });
  for (const file of files(root)) {
    for (const matcher of matchers) assert.equal(matcher.createFilter()(file, fs.statSync(file)), false, file);
  }
  assert.ok(matchers.some((m) => m.createFilter()(path.join(repo, 'main.js'), fs.statSync(path.join(repo, 'main.js')))));
});
