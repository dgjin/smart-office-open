import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

test('静态楼层页内嵌模块可解析', () => {
  const html = readFileSync(new URL('../public/hq3d.html', import.meta.url), 'utf8');
  const source = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(source);
  const result = ts.transpileModule(source, {
    fileName: 'hq3d.js', reportDiagnostics: true,
    compilerOptions: { allowJs: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext }
  });
  assert.deepEqual(result.diagnostics?.map(issue => issue.messageText), []);
});

// Optional workbench gate. Never select a database from .env for destructive fixtures.
if (process.env.SMART_OFFICE_VERIFY_LAYOUT === 'true') {
  assert.match(process.env.MYSQL_DATABASE || '', /^smart_office_test_[A-Za-z0-9_]+$/);
  assert.equal(process.env.SMART_OFFICE_TEST_MYSQL, 'true');
  process.loadEnvFile();
  await import('./integration/hq3d-layout-import.test.ts');
}
