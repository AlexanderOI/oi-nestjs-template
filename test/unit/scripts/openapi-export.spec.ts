import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mock } from 'vitest';
import { writeOpenApiFile } from '../../../scripts/openapi-export.js';

// writeOpenApiFile is what `bun run openapi:export [-- --check]` runs once the
// document is built; the build itself needs dist/ and is checked by hand.
describe('scripts/openapi-export.ts', () => {
  let dir: string;
  let file: string;
  let io: {
    log: Mock<(message: string) => void>;
    error: Mock<(message: string) => void>;
  };
  const content = '{\n  "openapi": "3.0.0"\n}\n';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'openapi-export-'));
    file = join(dir, 'docs', 'openapi.json');
    io = {
      log: vi.fn<(message: string) => void>(),
      error: vi.fn<(message: string) => void>(),
    };
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes the file, creating its folder', () => {
    expect(writeOpenApiFile(content, file, { check: false }, io)).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(content);
    expect(io.log).toHaveBeenCalledWith(`Wrote ${file}`);
  });

  it('--check: exits 0 and writes nothing when the file is up to date', () => {
    writeOpenApiFile(content, file, { check: false }, io);
    io.log.mockClear();
    expect(writeOpenApiFile(content, file, { check: true }, io)).toBe(0);
    expect(io.log).toHaveBeenCalledWith(`${file} is up to date.`);
    expect(io.error).not.toHaveBeenCalled();
  });

  it('--check: accepts CRLF line endings (git autocrlf)', () => {
    writeOpenApiFile(
      content.replaceAll('\n', '\r\n'),
      file,
      { check: false },
      io,
    );
    expect(writeOpenApiFile(content, file, { check: true }, io)).toBe(0);
  });

  it('--check: exits 1 with a clear message and leaves a stale file as it is', () => {
    writeOpenApiFile('{}\n', file, { check: false }, io);
    expect(writeOpenApiFile(content, file, { check: true }, io)).toBe(1);
    expect(io.error).toHaveBeenCalledWith(
      `${file} is out of date: run bun run openapi:export and commit it.`,
    );
    expect(readFileSync(file, 'utf8')).toBe('{}\n');
  });

  it('--check: exits 1 and creates nothing when the file is missing', () => {
    expect(writeOpenApiFile(content, file, { check: true }, io)).toBe(1);
    expect(existsSync(file)).toBe(false);
  });
});
