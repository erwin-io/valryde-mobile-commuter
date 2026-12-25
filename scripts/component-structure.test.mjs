import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

const appRoot = fileURLToPath(new URL('../src/app/', import.meta.url));
const files = (directory) =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });

/** Detect Angular component decorators, including aliases and namespace imports. */
function components(source) {
  const named = new Set(['Component']);
  const namespaces = new Set();
  for (const item of source.statements) {
    if (!ts.isImportDeclaration(item) || item.moduleSpecifier.text !== '@angular/core') continue;
    const bindings = item.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const binding of bindings.elements) {
        if ((binding.propertyName ?? binding.name).text === 'Component') named.add(binding.name.text);
      }
    } else if (bindings && ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
    }
  }
  const matches = [];
  function visit(node) {
    if (ts.isClassDeclaration(node)) {
      for (const decorator of ts.getDecorators(node) ?? []) {
        const call = decorator.expression;
        if (!ts.isCallExpression(call)) continue;
        const callee = call.expression;
        const recognized = ts.isIdentifier(callee) && named.has(callee.text)
          || ts.isPropertyAccessExpression(callee) && callee.name.text === 'Component'
            && ts.isIdentifier(callee.expression) && namespaces.has(callee.expression.text);
        if (recognized) matches.push(call.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return matches;
}

function resource(file, value, extension) {
  assert.ok(value && ts.isStringLiteralLike(value), `${file}: resource URL must be static`);
  assert.ok(value.text.startsWith('./') || value.text.startsWith('../'), `${file}: use a relative resource URL`);
  const resolved = path.resolve(path.dirname(file), value.text);
  const relative = path.relative(appRoot, resolved);
  assert.ok(!relative.startsWith('..') && !path.isAbsolute(relative), `${file}: resource must remain in src/app`);
  assert.ok(resolved.endsWith(extension) && fs.existsSync(resolved) && fs.statSync(resolved).isFile(), `${file}: missing or wrong resource type: ${value.text}`);
}

test('production Angular components use external templates, component folders and reusable SCSS', () => {
  let count = 0;
  for (const file of files(appRoot).filter((entry) => entry.endsWith('.ts') && !entry.endsWith('.spec.ts'))) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const metadata of components(source)) {
      count++;
      assert.ok(metadata && ts.isObjectLiteralExpression(metadata), `${file}: component metadata must be inspectable`);
      const entries = new Map();
      for (const property of metadata.properties) {
        assert.ok(!ts.isSpreadAssignment(property), `${file}: avoid obscuring component resources with metadata spreads`);
        if (ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
          entries.set(property.name.text, property.initializer);
        }
      }
      assert.ok(!entries.has('template'), `${file}: move the template into an HTML file`);
      assert.ok(!entries.has('styles'), `${file}: move inline styles into SCSS`);
      const name = path.basename(file, '.ts');
      if (file !== path.join(appRoot, 'app.ts')) {
        assert.equal(path.basename(path.dirname(file)), name.replace(/\.(page|component)$/, ''), `${file}: use one component/page directory`);
      }
      const template = entries.get('templateUrl');
      resource(file, template, '.html');
      assert.equal(path.resolve(path.dirname(file), template.text), path.join(path.dirname(file), name + '.html'), `${file}: locate HTML beside its source`);
      if (entries.has('styleUrl')) resource(file, entries.get('styleUrl'), '.scss');
      if (entries.has('styleUrls')) {
        const array = entries.get('styleUrls');
        assert.ok(ts.isArrayLiteralExpression(array), `${file}: styleUrls must be explicit`);
        for (const url of array.elements) resource(file, url, '.scss');
      }
    }
  }
  assert.ok(count >= 19, `Expected at least the 19 production Angular components, found ${count}`);
});

test('outlined Ionic fields use native floating labels and Material mode', () => {
  let count = 0;
  for (const file of files(appRoot).filter((entry) => entry.endsWith('.html'))) {
    const template = fs.readFileSync(file, 'utf8');
    for (const [tag] of template.matchAll(/<ion-(?:input|textarea|select)\b[^>]*>/g)) {
      if (!/\bfill="outline"/.test(tag)) continue;
      count++;
      assert.match(tag, /\blabelPlacement="floating"/, file);
      assert.match(tag, /\bmode="md"/, file);
    }
  }
  assert.ok(count > 0, 'Expected outlined form fields');
});
