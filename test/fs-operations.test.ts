import {resolve, join} from 'node:path';
import {
  mkdtemp,
  mkdir,
  writeFile,
  symlink,
  rm,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
} from 'vitest';
import {readDirectory} from '../src/lib/fs-operations.js';

const FIXTURES_DIR = resolve(import.meta.dirname, 'fixtures/sample-tree');

describe('readDirectory', () => {
  it('reads directory entries with correct names and paths', async () => {
    const entries = await readDirectory(FIXTURES_DIR);

    const names = entries.map(entry => entry.name).toSorted();
    expect(names).toContain('src');
    expect(names).toContain('package.json');
    expect(names).toContain('README.md');
  });

  it('identifies files vs directories', async () => {
    const entries = await readDirectory(FIXTURES_DIR);

    const source = entries.find(entry => entry.name === 'src');
    expect(source?.kind).toBe('directory');

    const package_ = entries.find(entry => entry.name === 'package.json');
    expect(package_?.kind).toBe('file');
  });

  it('populates size for files', async () => {
    const entries = await readDirectory(FIXTURES_DIR);

    const package_ = entries.find(entry => entry.name === 'package.json');
    expect(package_?.size).toBeGreaterThan(0);
  });

  it('populates modifiedAt for files', async () => {
    const entries = await readDirectory(FIXTURES_DIR);

    const package_ = entries.find(entry => entry.name === 'package.json');
    expect(package_?.modifiedAt).toBeGreaterThan(0);
  });

  it('detects hidden files', async () => {
    const entries = await readDirectory(FIXTURES_DIR);

    const hidden = entries.find(entry => entry.name === '.hidden-file');
    expect(hidden).toBeDefined();
    expect(hidden?.isHidden).toBe(true);

    const package_ = entries.find(entry => entry.name === 'package.json');
    expect(package_?.isHidden).toBe(false);
  });

  it('sets correct absolute paths', async () => {
    const entries = await readDirectory(FIXTURES_DIR);

    const package_ = entries.find(entry => entry.name === 'package.json');
    expect(package_?.path).toBe(join(FIXTURES_DIR, 'package.json'));
  });

  it('throws on non-existent directory', async () => {
    await expect(
      readDirectory('/this/path/does/not/exist'),
    ).rejects.toThrow();
  });
});

describe('readDirectory with many symlinks (bounded concurrency)', () => {
  let temporary: string;
  const linkCount = 25; // > STAT_CONCURRENCY (10) to exercise the bounded worker pool

  beforeAll(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'ink-file-picker-symlinks-'));
    const targetDirectory = join(temporary, 'target-dir');
    const targetFile = join(temporary, 'target-file.txt');
    await mkdir(targetDirectory);
    await writeFile(targetFile, 'hello');

    // A mix of symlinks-to-dir, symlinks-to-file, and one broken symlink.
    for (let index = 0; index < linkCount; index++) {
      const destination = index % 2 === 0 ? targetDirectory : targetFile;
      await symlink(destination, join(temporary, `link-${String(index).padStart(2, '0')}`));
    }

    await symlink(join(temporary, 'nope-does-not-exist'), join(temporary, 'broken-link'));
  });

  afterAll(async () => {
    await rm(temporary, {recursive: true, force: true});
  });

  it('resolves every symlink target without dropping entries', async () => {
    const entries = await readDirectory(temporary);
    const links = entries.filter(entry => entry.name.startsWith('link-'));
    expect(links.length).toBe(linkCount);

    for (const link of links) {
      expect(link.kind).toBe('symlink');
      expect(link.symlinkTargetKind).toBeDefined();
    }

    const directoryLink = entries.find(entry => entry.name === 'link-00');
    expect(directoryLink?.symlinkTargetKind).toBe('directory');
    const fileLink = entries.find(entry => entry.name === 'link-01');
    expect(fileLink?.symlinkTargetKind).toBe('file');
  });

  it('marks a broken symlink with undefined target fields', async () => {
    const entries = await readDirectory(temporary);
    const broken = entries.find(entry => entry.name === 'broken-link');
    expect(broken?.kind).toBe('symlink');
    expect(broken?.symlinkTarget).toBeUndefined();
    expect(broken?.symlinkTargetKind).toBeUndefined();
  });
});
