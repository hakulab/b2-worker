import { describe, expect, it } from 'vitest';

import { isAllowedUnsignedPath } from '../src/access';

// -----------------------------------------------------------------------------
// Fixtures
// -----------------------------------------------------------------------------

const PUBLIC_PREFIXES = [
  'hakula-videos/avatars/',
  'hakula-videos/cache/',
  'hakula-videos/captions/',
  'hakula-videos/original-video-files/',
  'hakula-videos/redundancy/',
  'hakula-videos/storyboards/',
  'hakula-videos/streaming-playlists/',
  'hakula-videos/thumbnails/',
  'hakula-videos/torrents/',
  'hakula-videos/uploads/',
  'hakula-videos/web-videos/',
] as const;

// -----------------------------------------------------------------------------
// Allowed Paths
// -----------------------------------------------------------------------------

describe('isAllowedUnsignedPath', () => {
  describe('allowed public prefixes', () => {
    it.each(PUBLIC_PREFIXES)('allows a flat object key under %s', (prefix) => {
      const allowed = isAllowedUnsignedPath(`/${prefix}file.bin`, PUBLIC_PREFIXES);

      expect(allowed).toBe(true);
    });

    it.each([
      '/hakula-videos/streaming-playlists/hls/video-123/master.m3u8',
      '/hakula-videos/thumbnails/2026/04/preview.jpg',
      '/hakula-videos/captions/my%20subtitles%20%E4%B8%AD%E6%96%87.vtt',
      '/hakula-videos/web-videos/my-private-video.mp4',
    ])('allows nested, encoded, and non-segment private-substring path %s', (pathname) => {
      const allowed = isAllowedUnsignedPath(pathname, PUBLIC_PREFIXES);

      expect(allowed).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // Denied Paths
  // ---------------------------------------------------------------------------

  describe('denied private prefixes and segments', () => {
    it.each([
      '/hakula-videos/staging/upload.mp4',
      '/hakula-videos/user-exports/export-1.zip',
      '/hakula-videos/web-videos/private/a.mp4',
      '/hakula-videos/streaming-playlists/hls/private/id/master.m3u8',
      '/hakula-videos/web-videos/PRIVATE/a.mp4',
      '/hakula-videos/web-videos/Private/a.mp4',
      // cspell:disable-next-line
      '/hakula-videos/web-videos/p%72ivate/a.mp4',
      '/hakula-videos/web-videos/private',
    ])('denies private path %s', (pathname) => {
      const allowed = isAllowedUnsignedPath(pathname, PUBLIC_PREFIXES);

      expect(allowed).toBe(false);
    });
  });

  describe('denied traversal and unsafe encodings', () => {
    it.each([
      ['parent traversal', '/hakula-videos/avatars/../staging/a.mp4'],
      ['current segment', '/hakula-videos/avatars/./a.jpg'],
      ['lowercase encoded dot-dot', '/hakula-videos/avatars/%2e%2e/staging/a.mp4'],
      ['uppercase encoded dot-dot', '/hakula-videos/avatars/%2E%2E/staging/a.mp4'],
      ['lowercase encoded slash', '/hakula-videos/avatars/a%2fb.jpg'],
      ['uppercase encoded slash', '/hakula-videos/avatars/a%2Fb.jpg'],
      ['lowercase encoded backslash', '/hakula-videos/avatars/a%5cb.jpg'],
      ['uppercase encoded backslash', '/hakula-videos/avatars/a%5Cb.jpg'],
      ['raw backslash', '/hakula-videos/avatars/a\\b.jpg'],
      ['encoded NUL', '/hakula-videos/avatars/a%00.jpg'],
      ['raw NUL', '/hakula-videos/avatars/a\0.jpg'],
      ['double-encoded traversal', '/hakula-videos/avatars/%252e%252e/staging/a.mp4'],
      ['malformed percent escape', '/hakula-videos/avatars/%ZZ.jpg'],
      ['double slash', '/hakula-videos/avatars//a.jpg'],
      ['root path', '/'],
      ['bare prefix without trailing slash', '/hakula-videos/avatars'],
      ['trailing slash on prefix', '/hakula-videos/avatars/'],
      ['trailing slash on subpath', '/hakula-videos/avatars/sub/'],
      ['missing leading slash', 'hakula-videos/avatars/a.jpg'],
    ])('denies %s (%s)', (_label, pathname) => {
      const allowed = isAllowedUnsignedPath(pathname, PUBLIC_PREFIXES);

      expect(allowed).toBe(false);
    });
  });

  describe('denied unknown buckets, lookalikes, and case mismatches', () => {
    it.each([
      '/other-bucket/avatars/a.jpg',
      '/hakula-videos/unknown/a.jpg',
      '/hakula-videos/avatars-evil/a.jpg',
      '/hakula-videos/Avatars/a.jpg',
      '/Hakula-Videos/avatars/a.jpg',
    ])('denies non-matching path %s', (pathname) => {
      const allowed = isAllowedUnsignedPath(pathname, PUBLIC_PREFIXES);

      expect(allowed).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Fail-Closed Allowlist Handling
  // ---------------------------------------------------------------------------

  describe('fail-closed allowlist validation', () => {
    it('denies when allowedPrefixes is undefined', () => {
      const allowed = isAllowedUnsignedPath('/hakula-videos/avatars/a.jpg', undefined);

      expect(allowed).toBe(false);
    });

    it('denies when allowedPrefixes is empty', () => {
      const allowed = isAllowedUnsignedPath('/hakula-videos/avatars/a.jpg', []);

      expect(allowed).toBe(false);
    });

    it.each([
      ['root wildcard', '/'],
      ['bucket-only prefix', 'hakula-videos/'],
      ['missing trailing slash', 'hakula-videos/avatars'],
      ['private segment in prefix', 'hakula-videos/private/'],
      ['traversal segment in prefix', 'hakula-videos/../avatars/'],
    ])('ignores malformed or overly broad allowlist entry: %s', (_label, prefix) => {
      const allowed = isAllowedUnsignedPath('/hakula-videos/avatars/a.jpg', [prefix]);

      expect(allowed).toBe(false);
    });
  });
});
