import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAppHandler } from './serve-app.js';

test('serves the generated static root and extensionless prerendered pages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'site-web-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>Application</h1>');
    await writeFile(join(root, 'about.html'), '<h1>About</h1>');
    const handler = createAppHandler(() => new Response('API'), root);

    const home = await handler(new Request('http://localhost/'));
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Application/);
    assert.match(home.headers.get('content-type') ?? '', /text\/html/);

    const about = await handler(new Request('http://localhost/about'));
    assert.equal(about.status, 200);
    assert.match(await about.text(), /About/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('routes API endpoints to the API app and blocks paths outside the static root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'site-web-'));
  try {
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'index.html'), 'home');
    let apiPath: string | undefined;
    const handler = createAppHandler((request) => {
      apiPath = new URL(request.url).pathname;
      return new Response('{"status":"ok"}', {
        headers: { 'Content-Type': 'application/json' }
      });
    }, root);

    const health = await handler(new Request('http://localhost/api/health'));
    assert.equal(health.status, 200);
    assert.equal(apiPath, '/api/health');

    const traversal = await handler(new Request('http://localhost/..%2Fsecret'));
    assert.equal(traversal.status, 404);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
