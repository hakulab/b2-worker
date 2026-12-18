import type { Cache, ExecutionContext } from '@cloudflare/workers-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Env } from '../src/types';
import worker from '../src/worker';

// -----------------------------------------------------------------------------
// Fixtures & Helpers
// -----------------------------------------------------------------------------

const BASE_ENV: Env = {
  B2_HOSTNAME: 's3.us-west-004.backblazeb2.com',
  UMAMI_ENDPOINT: 'https://umami.example.com/api/send',
  UMAMI_WEBSITE_ID: '00000000-0000-4000-8000-000000000000',
  UNSIGNED_ALLOWED_PREFIXES: ['hakula-videos/avatars/', 'hakula-videos/web-videos/'],
};

interface MockRuntime {
  cacheMatch: ReturnType<typeof vi.fn<Cache['match']>>;
  cachePut: ReturnType<typeof vi.fn<Cache['put']>>;
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  waitUntil: ReturnType<typeof vi.fn<ExecutionContext['waitUntil']>>;
  ctx: ExecutionContext;
}

const createMockRuntime = (): MockRuntime => {
  const cacheMatch = vi.fn<Cache['match']>().mockResolvedValue(undefined);
  const cachePut = vi.fn<Cache['put']>().mockResolvedValue(undefined);
  const fetchMock = vi.fn<typeof fetch>();
  const waitUntil = vi.fn<ExecutionContext['waitUntil']>();

  vi.stubGlobal('caches', {
    default: {
      match: cacheMatch,
      put: cachePut,
      delete: vi.fn<Cache['delete']>().mockResolvedValue(false),
    },
  });
  vi.stubGlobal('fetch', fetchMock);

  const ctx = {
    waitUntil,
    passThroughOnException: vi.fn(),
    props: {},
  } as unknown as ExecutionContext;

  return {
    cacheMatch,
    cachePut,
    fetchMock,
    waitUntil,
    ctx,
  };
};

const expectCorsHeaders = (response: Response): void => {
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
  expect(response.headers.get('Access-Control-Expose-Headers')).toBe(
    'Content-Length, Content-Range, Content-Type',
  );
};

// -----------------------------------------------------------------------------
// Worker Lifecycle Tests
// -----------------------------------------------------------------------------

describe('worker.fetch', () => {
  let runtime: MockRuntime;

  beforeEach(() => {
    runtime = createMockRuntime();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('CORS preflight', () => {
    it('returns 204 for OPTIONS without touching cache or upstream', async () => {
      const request = new Request('https://b2.example.com/hakula-videos/staging/file.mp4', {
        method: 'OPTIONS',
      });

      const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

      expect(response.status).toBe(204);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(response.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
      expect(response.headers.get('Access-Control-Allow-Headers')).toBe('Range');
      expect(response.headers.get('Access-Control-Max-Age')).toBe('86400');
      expect(runtime.cacheMatch).not.toHaveBeenCalled();
      expect(runtime.fetchMock).not.toHaveBeenCalled();
      expect(runtime.waitUntil).not.toHaveBeenCalled();
    });
  });

  describe('pre-signed S3 requests', () => {
    it('forwards a valid pre-signed request on a non-allowlisted path unchanged to B2', async () => {
      const query =
        'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=20990101T000000Z&X-Amz-Expires=3600&X-Amz-Signature=abc123';
      const request = new Request(
        `https://b2.example.com/cloudreve-bucket/private/file.bin?${query}`,
      );
      runtime.fetchMock.mockResolvedValueOnce(
        new Response('binary-body', {
          status: 200,
          headers: { 'Content-Length': '11' },
        }),
      );

      const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

      expect(response.status).toBe(200);
      expect(await response.text()).toBe('binary-body');
      expectCorsHeaders(response);
      expect(runtime.fetchMock).toHaveBeenCalledTimes(1);
      const [upstreamRequest] = runtime.fetchMock.mock.calls[0] ?? [];
      expect(upstreamRequest).toBeInstanceOf(Request);
      if (!(upstreamRequest instanceof Request)) {
        throw new Error('Expected upstream fetch to be called with a Request instance');
      }
      expect(upstreamRequest.url).toBe(
        `https://${BASE_ENV.B2_HOSTNAME}/cloudreve-bucket/private/file.bin?${query}`,
      );
    });

    it('returns 401 for an expired pre-signed URL without calling B2', async () => {
      const query =
        'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=20200101T000000Z&X-Amz-Expires=60&X-Amz-Signature=abc123';
      const request = new Request(
        `https://b2.example.com/cloudreve-bucket/private/file.bin?${query}`,
      );

      const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

      expect(response.status).toBe(401);
      expectCorsHeaders(response);
      expect(runtime.fetchMock).not.toHaveBeenCalled();
    });

    it('treats an empty X-Amz-Signature parameter as unsigned and returns 403', async () => {
      const request = new Request(
        'https://b2.example.com/cloudreve-bucket/private/file.bin?X-Amz-Signature=',
      );

      const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

      expect(response.status).toBe(403);
      expectCorsHeaders(response);
      expect(runtime.cacheMatch).not.toHaveBeenCalled();
      expect(runtime.fetchMock).not.toHaveBeenCalled();
      expect(runtime.waitUntil).not.toHaveBeenCalled();
    });
  });

  describe('unsigned requests', () => {
    it.each(['GET', 'HEAD'] as const)(
      'allows %s on an allowlisted prefix through cache lookup and B2 fetch',
      async (method) => {
        const request = new Request('https://b2.example.com/hakula-videos/avatars/a.jpg', {
          method,
        });
        runtime.fetchMock.mockResolvedValueOnce(
          new Response(method === 'HEAD' ? null : 'image-bytes', {
            status: 200,
            headers: {
              'Content-Length': '11',
              'Content-Type': 'image/jpeg',
            },
          }),
        );

        const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

        expect(response.status).toBe(200);
        expectCorsHeaders(response);
        expect(runtime.cacheMatch).toHaveBeenCalledTimes(1);
        expect(runtime.fetchMock).toHaveBeenCalledTimes(1);
        expect(runtime.waitUntil).toHaveBeenCalledTimes(1);
        expect(runtime.cachePut).toHaveBeenCalledTimes(1);
      },
    );

    it('strips query parameters on allowed unsigned requests before signing or fetching from B2', async () => {
      const request = new Request(
        'https://b2.example.com/hakula-videos/avatars/a.jpg?response-content-type=text/html&versionId=1',
      );
      runtime.fetchMock.mockResolvedValueOnce(
        new Response('image-bytes', {
          status: 200,
          headers: {
            'Content-Length': '11',
            'Content-Type': 'image/jpeg',
          },
        }),
      );
      const envWithCredentials: Env = {
        ...BASE_ENV,
        B2_ACCESS_KEY_ID: 'test-key-id',
        B2_SECRET_ACCESS_KEY: 'test-secret-key',
      };

      const response = await worker.fetch(request, envWithCredentials, runtime.ctx);

      expect(response.status).toBe(200);
      expect(runtime.fetchMock).toHaveBeenCalledTimes(1);
      const [upstreamRequest] = runtime.fetchMock.mock.calls[0] ?? [];
      expect(upstreamRequest).toBeInstanceOf(Request);
      if (!(upstreamRequest instanceof Request)) {
        throw new Error('Expected upstream fetch to be called with a Request instance');
      }
      expect(upstreamRequest.url).toBe(
        `https://${BASE_ENV.B2_HOSTNAME}/hakula-videos/avatars/a.jpg`,
      );
    });

    it.each([
      ['staging prefix', '/hakula-videos/staging/file.mp4'],
      ['private segment', '/hakula-videos/web-videos/private/file.mp4'],
      ['encoded traversal', '/hakula-videos/avatars/%2e%2e/staging/file.mp4'],
    ])('rejects forbidden unsigned GET (%s) with 403 and no side effects', async (_label, path) => {
      const request = new Request(`https://b2.example.com${path}?logical_path=/downloads/file.mp4`);

      const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

      expect(response.status).toBe(403);
      expect(await response.text()).toBe('Forbidden');
      expectCorsHeaders(response);
      expect(runtime.cacheMatch).not.toHaveBeenCalled();
      expect(runtime.fetchMock).not.toHaveBeenCalled();
      expect(runtime.waitUntil).not.toHaveBeenCalled();
    });

    it('rejects forbidden unsigned HEAD with 403, empty body, and no side effects', async () => {
      const request = new Request('https://b2.example.com/hakula-videos/staging/file.mp4', {
        method: 'HEAD',
      });

      const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

      expect(response.status).toBe(403);
      expect(response.body).toBeNull();
      expectCorsHeaders(response);
      expect(runtime.cacheMatch).not.toHaveBeenCalled();
      expect(runtime.fetchMock).not.toHaveBeenCalled();
      expect(runtime.waitUntil).not.toHaveBeenCalled();
    });

    it.each(['POST', 'PUT', 'DELETE'] as const)(
      'rejects disallowed unsigned %s on an allowlisted prefix with 405 and no side effects',
      async (method) => {
        const request = new Request('https://b2.example.com/hakula-videos/avatars/a.jpg', {
          method,
        });

        const response = await worker.fetch(request, BASE_ENV, runtime.ctx);

        expect(response.status).toBe(405);
        expect(response.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
        expectCorsHeaders(response);
        expect(runtime.cacheMatch).not.toHaveBeenCalled();
        expect(runtime.fetchMock).not.toHaveBeenCalled();
        expect(runtime.waitUntil).not.toHaveBeenCalled();
      },
    );
  });
});
