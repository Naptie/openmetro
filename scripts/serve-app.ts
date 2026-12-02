import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

type ApiFetch = (request: Request) => Response | Promise<Response>;

const API_PATHS = ['/api', '/swagger', '/json', '/openapi.json'];

function isApiPath(pathname: string): boolean {
  return API_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

function isWithinRoot(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}

async function getFilePath(canonicalRoot: string, path: string): Promise<string | undefined> {
  try {
    if (!(await stat(path)).isFile()) return undefined;
    const canonicalPath = await realpath(path);
    return isWithinRoot(canonicalRoot, canonicalPath) ? canonicalPath : undefined;
  } catch (error) {
    if (isMissingFileError(error)) return undefined;
    throw error;
  }
}

async function findStaticFile(
  root: string,
  canonicalRoot: string,
  pathname: string
): Promise<string | undefined> {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }

  if (decodedPath.includes('\0') || decodedPath.includes('\\')) return undefined;

  const candidate = resolve(root, `.${decodedPath}`);
  if (!isWithinRoot(root, candidate)) return undefined;

  const candidates = [candidate];
  if (decodedPath.endsWith('/')) {
    candidates.push(join(candidate, 'index.html'));
  } else if (!extname(decodedPath)) {
    candidates.push(`${candidate}.html`, join(candidate, 'index.html'));
  }

  for (const path of candidates) {
    if (!isWithinRoot(root, path)) continue;
    const filePath = await getFilePath(canonicalRoot, path);
    if (filePath) return filePath;
  }
  return undefined;
}

export function createAppHandler(apiFetch: ApiFetch, webRoot: string) {
  const root = resolve(webRoot);
  const canonicalRoot = realpath(root);

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (isApiPath(url.pathname)) return apiFetch(request);

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET, HEAD' }
      });
    }

    const filePath = await findStaticFile(root, await canonicalRoot, url.pathname);
    if (!filePath) return new Response('Not Found', { status: 404 });

    const file = Bun.file(filePath);
    const headers = new Headers({
      'Content-Type': file.type || 'application/octet-stream',
      'Cache-Control': filePath.includes(`${sep}_app${sep}immutable${sep}`)
        ? 'public, max-age=31536000, immutable'
        : 'no-cache'
    });
    return new Response(request.method === 'HEAD' ? null : file, { headers });
  };
}

const scriptPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (scriptPath === fileURLToPath(import.meta.url)) {
  const webRoot = resolve(
    process.env.STATIC_ROOT ??
      join(fileURLToPath(new URL('..', import.meta.url)), 'packages/web/build')
  );
  if (!existsSync(join(webRoot, 'index.html'))) {
    throw new Error(`Static build is missing: ${webRoot}`);
  }

  const { createApp } = await import('../packages/core/src/api/server.js');
  const app = createApp();
  const port = Number(process.env.PORT ?? 8790);
  const hostname = process.env.HOST ?? '127.0.0.1';
  Bun.serve({
    hostname,
    port,
    fetch: createAppHandler((request) => app.fetch(request), webRoot)
  });
  console.log(`Application listening on http://${hostname}:${port}`);
}
