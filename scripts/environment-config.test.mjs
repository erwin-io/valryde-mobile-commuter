import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('Angular selects production environment by file replacement, never runtime platform', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../angular.json', import.meta.url), 'utf8'));
  const { build, serve } = config.projects['valryde-mobile-commuter'].architect;
  assert.deepEqual(build.configurations.production.fileReplacements, [
    { replace: 'src/environments/environment.ts', with: 'src/environments/environment.prod.ts' },
  ]);
  assert.equal(build.configurations.development.fileReplacements, undefined);
  assert.equal(build.defaultConfiguration, 'production');
  assert.equal(serve.defaultConfiguration, 'development');
  assert.equal(serve.configurations.development.buildTarget, 'valryde-mobile-commuter:build:development');
  assert.equal(serve.options.proxyConfig, 'proxy.conf.mjs');
  const source = fs.readFileSync(new URL('../src/app/app.config.ts', import.meta.url), 'utf8');
  assert.match(source, /provide:\s*APP_CONFIG,\s*useValue:\s*environment/);
  assert.doesNotMatch(source, /isDevMode|isNativePlatform|vercel\.app/);
});

test('dev proxy defaults to local, optionally targets hosted API with TLS verification', async () => {
  const original = process.env.VALRYDE_API_URL;
  try {
    delete process.env.VALRYDE_API_URL;
    const local = (await import('../proxy.conf.mjs?local')).default['/api'];
    assert.equal(local.target, 'http://127.0.0.1:3000');
    process.env.VALRYDE_API_URL = 'https://valryde-api.vercel.app';
    const hosted = (await import('../proxy.conf.mjs?hosted')).default['/api'];
    assert.equal(hosted.target, 'https://valryde-api.vercel.app');
    assert.equal(hosted.secure, true);
    assert.equal(hosted.changeOrigin, true);
  } finally {
    if (original === undefined) delete process.env.VALRYDE_API_URL;
    else process.env.VALRYDE_API_URL = original;
  }
});
