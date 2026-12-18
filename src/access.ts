// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

// Percent-encoded dot, slash, backslash, or NUL (case-insensitive).
const ENCODED_UNSAFE_RE = /%(?:2e|2f|5c|00)/i;

// Double- or multi-encoded percent sequence (e.g. %252e).
const DOUBLE_ENCODED_RE = /%25[0-9a-f]{2}/i;

const hasUnsafeSegmentChar = (segment: string): boolean => {
  for (let i = 0; i < segment.length; i += 1) {
    const code = segment.charCodeAt(i);
    if (code === 0x2f || code === 0x5c || code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

const isValidSegment = (segment: string): boolean => {
  if (segment.length === 0 || segment === '.' || segment === '..') {
    return false;
  }
  if (hasUnsafeSegmentChar(segment)) {
    return false;
  }
  if (segment.toLowerCase() === 'private') {
    return false;
  }
  return true;
};

const parseRequestPath = (pathname: string): string[] | null => {
  if (
    !pathname.startsWith('/') ||
    pathname.includes('\\') ||
    pathname.includes('\0') ||
    ENCODED_UNSAFE_RE.test(pathname) ||
    DOUBLE_ENCODED_RE.test(pathname)
  ) {
    return null;
  }

  const rawSegments = pathname.slice(1).split('/');
  const decodedSegments: string[] = [];

  for (const rawSegment of rawSegments) {
    if (rawSegment.length === 0) {
      return null;
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      return null;
    }

    if (!isValidSegment(decoded)) {
      return null;
    }
    decodedSegments.push(decoded);
  }

  return decodedSegments;
};

const parseAllowedPrefix = (prefix: unknown): string[] | null => {
  if (typeof prefix !== 'string' || !prefix.endsWith('/')) {
    return null;
  }

  const trimmed = (prefix.startsWith('/') ? prefix.slice(1) : prefix).slice(0, -1);
  const segments = trimmed.split('/');
  if (segments.length < 2) {
    return null;
  }

  for (const segment of segments) {
    if (!isValidSegment(segment)) {
      return null;
    }
  }

  return segments;
};

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

export const isAllowedUnsignedPath = (
  pathname: string,
  allowedPrefixes?: readonly string[],
): boolean => {
  if (!Array.isArray(allowedPrefixes) || allowedPrefixes.length === 0) {
    return false;
  }

  const pathSegments = parseRequestPath(pathname);
  if (!pathSegments) {
    return false;
  }

  for (const prefix of allowedPrefixes) {
    const prefixSegments = parseAllowedPrefix(prefix);
    if (!prefixSegments || pathSegments.length <= prefixSegments.length) {
      continue;
    }
    if (prefixSegments.every((seg, i) => pathSegments[i] === seg)) {
      return true;
    }
  }

  return false;
};
