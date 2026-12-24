import { ProjectValidator } from './project.validator';
import { ProjectMetadata } from '../interfaces/project.interface';

describe('ProjectValidator', () => {
  const validMeta = (): ProjectMetadata => ({
    projectName: 'Test Project',
    version: '1.0.0',
    categories: [{ id: 'main-character', name: 'Main Character', color: '#FF0000' }],
    tags: [{ id: 'magic-user', name: 'Magic User', color: '#0000FF' }],
    casts: [],
    books: [],
    settings: { defaultCategory: 'main-character' },
  });

  it('validates project metadata, references, duplicates, and optional series/sagas', () => {
    expect(ProjectValidator.validateProjectMetadata(validMeta())).toEqual({ isValid: true, errors: [] });
    expect(ProjectValidator.validateProjectMetadata({ ...validMeta(), version: '2.5.10' }).isValid).toBe(true);

    const withSeries = validMeta();
    withSeries.series = [{ id: 'dbs', name: 'DBS', color: '#e74c3c' }];
    withSeries.sagas = [{ id: 'zamasu', name: 'Zamasu', seriesId: 'dbs' }];
    withSeries.books = [{ id: 'vol-1', name: 'Vol 1', color: '#3498db', seriesId: 'dbs', sagaId: 'zamasu' }];
    expect(ProjectValidator.validateProjectMetadata(withSeries).isValid).toBe(true);

    const invalidCases: Array<[mutate: (m: any) => void, field: string, code: string]> = [
      [(m) => (m.projectName = ''), 'projectName', 'REQUIRED_FIELD'],
      [(m) => (m.version = ''), 'version', 'REQUIRED_FIELD'],
      [(m) => (m.version = 'bad'), 'version', 'INVALID_FORMAT'],
      [(m) => (m.categories = 'nope'), 'categories', 'INVALID_TYPE'],
      [(m) => (m.tags = 'nope'), 'tags', 'INVALID_TYPE'],
      [(m) => m.categories.push({ id: 'main-character', name: 'Dup', color: '#FF0000' }), 'categories', 'DUPLICATE_ID'],
      [(m) => m.tags.push({ id: 'magic-user', name: 'Dup', color: '#0000FF' }), 'tags', 'DUPLICATE_ID'],
      [(m) => (m.settings = null), 'settings', 'REQUIRED_FIELD'],
      [(m) => (m.settings.defaultCategory = 'missing'), 'settings.defaultCategory', 'INVALID_REFERENCE'],
      [(m) => m.categories.push({ id: '', name: 'Bad', color: '#FF0000' }), 'categories[1].id', 'REQUIRED_FIELD'],
      [(m) => { m.series = []; m.sagas = [{ id: 'z', name: 'Z', seriesId: 'missing' }]; }, 'sagas[0].seriesId', 'INVALID_REFERENCE'],
      [(m) => {
        m.series = [{ id: 'dbs', name: 'DBS' }, { id: 'hp', name: 'HP' }];
        m.sagas = [{ id: 'z', name: 'Z', seriesId: 'dbs' }];
        m.books = [{ id: 'v1', name: 'V1', color: '#3498db', seriesId: 'hp', sagaId: 'z' }];
      }, 'books[0].sagaId', 'INVALID_REFERENCE'],
    ];
    for (const [mutate, field, code] of invalidCases) {
      const m = validMeta();
      mutate(m);
      const result = ProjectValidator.validateProjectMetadata(m);
      expect(result.isValid).withContext(`${field}:${code}`).toBe(false);
      expect(result.errors.some((e) => e.field === field && e.code === code)).withContext(`${field}:${code}`).toBe(true);
    }
  });

  it('validates categories and tags', () => {
    expect(ProjectValidator.validateCategory({ id: 'main-character', name: 'Main', color: '#F00' }).isValid).toBe(true);
    expect(ProjectValidator.validateTag({ id: 'ceós', name: 'Ceós', color: '#FF0000' }).isValid).toBe(true);

    const badCat: Array<[any, string, string]> = [
      [{ id: '', name: 'A', color: '#FF0000' }, 'id', 'REQUIRED_FIELD'],
      [{ id: 'a', name: '', color: '#FF0000' }, 'name', 'REQUIRED_FIELD'],
      [{ id: 'a', name: 'A', color: '' }, 'color', 'REQUIRED_FIELD'],
      [{ id: 'Bad Id', name: 'A', color: '#FF0000' }, 'id', 'INVALID_FORMAT'],
      [{ id: 'a', name: 'A', color: 'red' }, 'color', 'INVALID_FORMAT'],
      [{ id: 'a', name: 'A', color: '#FF0000', description: 'a'.repeat(501) }, 'description', 'INVALID_LENGTH'],
    ];
    for (const [cat, field, code] of badCat) {
      const res = ProjectValidator.validateCategory(cat);
      expect(res.isValid).toBe(false);
      expect(res.errors.some((e) => e.field === field && e.code === code)).toBe(true);
    }

    for (const [tag, field, code] of [
      [{ id: '', name: 'T', color: '#FF0000' }, 'id', 'REQUIRED_FIELD'],
      [{ id: 't', name: '', color: '#FF0000' }, 'name', 'REQUIRED_FIELD'],
      [{ id: 't', name: 'T', color: '' }, 'color', 'REQUIRED_FIELD'],
      [{ id: 'Bad Tag', name: 'T', color: '#FF0000' }, 'id', 'INVALID_FORMAT'],
      [{ id: 't', name: 'T', color: 'blue' }, 'color', 'INVALID_FORMAT'],
    ] as const) {
      const res = ProjectValidator.validateTag(tag as any);
      expect(res.isValid).toBe(false);
      expect(res.errors.some((e) => e.field === field && e.code === code)).toBe(true);
    }
  });

  it('validates books, series, and sagas', () => {
    expect(ProjectValidator.validateBook({ id: 'n23', name: '', code: 'n23', color: '#FF0000', status: 'published', publicationDate: '2024-01-15' }).isValid).toBe(true);
    for (const [book, field, code] of [
      [{ id: '', name: 'B', color: '#FF0000' }, 'id', 'REQUIRED_FIELD'],
      [{ id: 'b', name: '', color: '#FF0000' }, 'name', 'REQUIRED_FIELD'],
      [{ id: 'b', name: 'B', color: '' }, 'color', 'REQUIRED_FIELD'],
      [{ id: 'Bad Book', name: 'B', color: '#FF0000' }, 'id', 'INVALID_FORMAT'],
      [{ id: 'b', name: 'B', color: '#FF0000', code: 'a'.repeat(51) }, 'code', 'INVALID_LENGTH'],
      [{ id: 'b', name: 'B', color: '#FF0000', status: 'bad' }, 'status', 'INVALID_VALUE'],
      [{ id: 'b', name: 'B', color: '#FF0000', publicationDate: 'bad' }, 'publicationDate', 'INVALID_FORMAT'],
      [{ id: 'b', name: 'B', color: '#FF0000', description: 'a'.repeat(1001) }, 'description', 'INVALID_LENGTH'],
    ] as const) {
      const res = ProjectValidator.validateBook(book as any);
      expect(res.isValid).toBe(false);
      expect(res.errors.some((e) => e.field === field && e.code === code)).toBe(true);
    }

    expect(ProjectValidator.validateSeries({ id: 'hp', name: 'HP', color: '#3498db' }).isValid).toBe(true);
    expect(ProjectValidator.validateSeries({ id: 'hp', name: '' }).errors.some((e) => e.field === 'name' && e.code === 'REQUIRED_FIELD')).toBe(true);
    expect(ProjectValidator.validateSeries({ id: 'Bad Id', name: 'HP' }).errors.some((e) => e.field === 'id' && e.code === 'INVALID_FORMAT')).toBe(true);
    expect(ProjectValidator.validateSaga({ id: 'z', name: 'Z', seriesId: 'dbs' }).isValid).toBe(true);
    expect(ProjectValidator.validateSaga({ id: 'z', name: 'Z', seriesId: '' }).errors.some((e) => e.field === 'seriesId' && e.code === 'REQUIRED_FIELD')).toBe(true);
  });

  it('validates project settings and configured folder paths', () => {
    expect(ProjectValidator.validateProjectSettings({
      defaultCategory: 'main-character', charactersFolder: 'personas',
      housesFolder: 'noble-houses', workflowsFolder: 'flows/comfy', knowledgeFolder: 'notes/world',
    }).isValid).toBe(true);
    expect(ProjectValidator.validateProjectSettings({ defaultCategory: '' }).errors)
      .toContain(jasmine.objectContaining({ field: 'defaultCategory', code: 'REQUIRED_FIELD' }));

    for (const [field, label] of [['housesFolder', 'Houses'], ['workflowsFolder', 'Workflows'], ['knowledgeFolder', 'Knowledge']] as const) {
      expect(ProjectValidator.validateProjectSettings({ defaultCategory: 'main', [field]: '../outside' }).errors)
        .toContain(jasmine.objectContaining({ field, code: 'INVALID_VALUE', message: `${label} folder cannot contain parent path (..)` }));
      expect(ProjectValidator.validateProjectSettings({ defaultCategory: 'main', [field]: 'bad:name' }).errors)
        .toContain(jasmine.objectContaining({ field, code: 'INVALID_VALUE', message: `${label} folder contains invalid characters` }));
    }
  });
});
