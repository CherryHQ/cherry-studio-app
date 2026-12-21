import { TrashKindSchema, TrashQuerySchema } from '../trash';

test('trash queries validate bounded pagination and category filters', () => {
  expect(TrashQuerySchema.parse({})).toEqual({ limit: 30 });
  expect(TrashQuerySchema.parse({ limit: '10', filter: 'session' })).toEqual({
    filter: 'session',
    limit: 10,
  });
  expect(TrashQuerySchema.parse({ filter: 'agent' })).toEqual({ filter: 'agent', limit: 30 });
  expect(TrashQuerySchema.parse({ filter: 'files' })).toEqual({ filter: 'files', limit: 30 });
  expect(TrashQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
  expect(TrashQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  expect(TrashQuerySchema.safeParse({ filter: 'unknown' }).success).toBe(false);
  expect(TrashQuerySchema.safeParse({ kind: 'session' }).success).toBe(false);
  expect(TrashQuerySchema.safeParse({ arbitrary: true }).success).toBe(false);
  expect(TrashKindSchema.options).toEqual(['file', 'folder', 'session', 'agent']);
});
