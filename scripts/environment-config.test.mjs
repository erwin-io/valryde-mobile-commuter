import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('Angular selects production environment by file replacement, never runtime platform', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../angular.json', import.meta.url), 'utf8'));
  const { build, serve } = config.projects.app.architect;
  assert.deepEqual(build.configurations.production.fileReplacements, [
    { replace: 'src/environments/environment.ts', with: 'src/environments/environment.prod.ts' },
  ]);
  assert.equal(build.configurations.development.fileReplacements, undefined);
  assert.equal(build.defaultConfiguration, 'production');
  assert.equal(build.options.outputPath, 'dist/valryde-mobile-commuter');
  const ionic = JSON.parse(fs.readFileSync(new URL('../ionic.config.json', import.meta.url), 'utf8'));
  assert.equal(ionic.type, 'angular-standalone');
  assert.deepEqual(ionic.integrations, { capacitor: {} });
  assert.equal(serve.defaultConfiguration, 'development');
  assert.equal(serve.configurations.development.buildTarget, 'app:build:development');
  assert.equal(serve.options.proxyConfig, 'proxy.conf.mjs');
  const source = fs.readFileSync(new URL('../src/app/app.config.ts', import.meta.url), 'utf8');
  assert.match(source, /provide:\s*APP_CONFIG,\s*useValue:\s*environment/);
  assert.doesNotMatch(source, /isDevMode|isNativePlatform|vercel\.app/);
});

test('dev proxy defaults to hosted HTTPS, optionally targets local API explicitly', async () => {
  const original = process.env.VALRYDE_API_URL;
  try {
    delete process.env.VALRYDE_API_URL;
    const hosted = (await import('../proxy.conf.mjs?hosted')).default['/api'];
    assert.equal(hosted.target, 'https://valryde-api.vercel.app');
    assert.equal(hosted.secure, true);
    assert.equal(hosted.changeOrigin, true);
    process.env.VALRYDE_API_URL = 'http://127.0.0.1:3000';
    const local = (await import('../proxy.conf.mjs?local')).default['/api'];
    assert.equal(local.target, 'http://127.0.0.1:3000');
    assert.equal(local.secure, true);
    assert.equal(local.changeOrigin, true);
  } finally {
    if (original === undefined) delete process.env.VALRYDE_API_URL;
    else process.env.VALRYDE_API_URL = original;
  }
});

test('native Android system-bar contrast follows the explicitly light Commuter UI', () => {
  const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(read('src/index.html'), /<meta name="color-scheme" content="light">/);
  assert.match(read('capacitor.config.ts'), /SystemBars:\s*\{\s*style:\s*'LIGHT'/);
  const theme = read('android/app/src/main/res/values/styles.xml');
  assert.match(theme, /AppTheme.NoActionBar" parent="Theme.AppCompat.Light.NoActionBar"/);
  assert.match(theme, /android:windowLightStatusBar">true</);
  assert.match(theme, /android:windowLightNavigationBar">true</);
  assert.match(read('android/app/src/main/res/values/system_bar_colors.xml'), /#0F172A/);
  assert.match(read('android/app/src/main/res/values-v26/system_bar_colors.xml'), /#FFFFFF/);
});
