import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  PaginationQuery,
  PaginationQueryDto,
} from '#/platform/pagination/pagination-query.dto';

// The same pipe the app registers (app.module.ts): undeclared fields are 400.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

class ByNameQuery extends PaginationQuery(['createdAt', 'name']) {}
class NoSearchQuery extends PaginationQuery(['createdAt', 'email'], { q: false }) {}

const parse = (metatype: new () => object, value: Record<string, unknown>) =>
  pipe.transform(value, { type: 'query', metatype });

const messages = async (
  metatype: new () => object,
  value: Record<string, unknown>,
) => {
  try {
    await parse(metatype, value);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { message: string[] })
      .message;
  }
  throw new Error('expected a 400');
};

describe('PaginationQuery', () => {
  it('keeps the defaults: limit 20, no sort, no q', async () => {
    expect({ ...(await parse(ByNameQuery, {})) }).toEqual({ limit: 20 });
  });

  it.each(['name', '-name', 'createdAt', '-createdAt'])(
    'accepts sort=%s',
    async (sort) => {
      expect(await parse(ByNameQuery, { sort })).toMatchObject({ sort });
    },
  );

  it('refuses a field the list does not sort by', async () => {
    expect(await messages(ByNameQuery, { sort: 'email' })).toEqual([
      'sort must be one of the following values: createdAt, -createdAt, name, -name',
    ]);
    expect(await messages(ByNameQuery, { sort: ['name', '-name'] })).toEqual([
      'sort must be one of the following values: createdAt, -createdAt, name, -name',
    ]);
  });

  it('trims q and refuses one over 100 characters', async () => {
    expect(await parse(ByNameQuery, { q: '  acme  ' })).toMatchObject({ q: 'acme' });
    expect(await parse(ByNameQuery, { q: 'a'.repeat(100) })).toMatchObject({
      q: 'a'.repeat(100),
    });
    expect(await messages(ByNameQuery, { q: 'a'.repeat(101) })).toEqual([
      'q must be shorter than or equal to 100 characters',
    ]);
  });

  it('leaves q out of a list that does not search', async () => {
    expect(await parse(NoSearchQuery, { sort: '-email' })).toMatchObject({
      sort: '-email',
    });
    expect(await messages(NoSearchQuery, { q: 'x' })).toEqual([
      'property q should not exist',
    ]);
  });

  it('keeps limit, after and page validated as before', async () => {
    expect(
      await parse(ByNameQuery, {
        limit: '5',
        page: '2',
      }),
    ).toMatchObject({ limit: 5, page: 2 });
    expect(await messages(ByNameQuery, { limit: '0' })).toEqual([
      'limit must not be less than 1',
    ]);
    expect(await messages(ByNameQuery, { after: 'nope' })).toEqual([
      'after must be a UUID',
    ]);
  });
});

describe('PaginationQueryDto', () => {
  it('sorts by createdAt only and searches with q', async () => {
    expect(
      await parse(PaginationQueryDto, { sort: 'createdAt', q: ' x ' }),
    ).toMatchObject({ sort: 'createdAt', q: 'x' });
    expect(await messages(PaginationQueryDto, { sort: 'name' })).toEqual([
      'sort must be one of the following values: createdAt, -createdAt',
    ]);
  });
});
