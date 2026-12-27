import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const evidence:string[]=[];
const full = process.env.SMART_OFFICE_VERIFY_FULL === 'true';
function suite(folder:string) {
  const files = readdirSync(folder).filter(file=>file.endsWith('.test.ts')).sort().map(file=>folder+'/'+file);
  assert.ok(files.length);
  const flags = folder==='tests' ? [] : ['--test-concurrency=1','--env-file-if-exists=.env'];
  const result = spawnSync(process.execPath, [...flags,'--test','--test-reporter=spec',...files], {
    env:{...process.env, ...(full ? {SMART_OFFICE_VERIFY_LAYOUT:'false'} : {})},
    encoding:'utf8',maxBuffer:16*1024*1024
  });
  if(result.error)throw result.error;
  const lines=result.stdout.split('\n');
  const summary=folder+' '+files.length+' files '+lines.filter(line=>/^ℹ (tests|pass|fail|skipped|cancelled)/.test(line)).join(' ');
  console.log(summary);
  evidence.push(summary);
  if(result.status!==0){
    console.error(result.stderr, result.stdout.split('failing tests:').pop()?.slice(-3200));
    process.exit(1);
  }
}
if(full){
  assert.match(process.env.MYSQL_DATABASE||'',/^smart_office_test_[A-Za-z0-9_]+$/);
  assert.equal(process.env.SMART_OFFICE_TEST_MYSQL,'true');
}
suite('tests');
if(full)suite('tests/integration');
if(process.env.SMART_OFFICE_VERIFY_BROWSER==='true'){
  assert.match(process.env.MYSQL_DATABASE||'',/^smart_office_test_[A-Za-z0-9_]+$/);
  assert.equal(process.env.SMART_OFFICE_TEST_MYSQL,'true');
  const result=spawnSync(process.execPath,['--env-file-if-exists=.env','node_modules/@playwright/test/cli.js','test','--reporter=list'],{
    encoding:'utf8',maxBuffer:16*1024*1024,env:{...process.env,FORCE_COLOR:'0'}
  });
  if(result.error)throw result.error;
  if(result.status!==0){
    mkdirSync('.wb/reports',{recursive:true});
    writeFileSync('.wb/reports/browser-failures.txt',result.stdout);
    console.error(result.stderr.slice(-500),result.stdout.slice(-3300));
    process.exit(1);
  }
  const summary=result.stdout.trim().split('\n').at(-1)||'';
  console.log(summary);
  evidence.push('Chrome '+summary);
}

if(process.env.SMART_OFFICE_VERIFY_DRILL==='true'){
  assert.match(process.env.MYSQL_DATABASE||'',/^smart_office_test_[A-Za-z0-9_]+$/);
  assert.equal(process.env.SMART_OFFICE_TEST_MYSQL,'true');
  for(const task of ['verify','native-drill']){
    const result=spawnSync(process.execPath,['--env-file-if-exists=.env','scripts/db/'+task+'.ts'],{encoding:'utf8'});
    if(result.error)throw result.error;
    if(result.status!==0){
      console.error(result.stdout.slice(-2000),result.stderr.slice(-500));
      process.exit(1);
    }
    evidence.push(result.stdout);
  }
}
if(full||process.env.SMART_OFFICE_VERIFY_BROWSER==='true'||process.env.SMART_OFFICE_VERIFY_DRILL==='true'){
  mkdirSync('.wb/reports',{recursive:true});
  writeFileSync('.wb/reports/suites-'+Date.now()+'.txt',evidence.join('\n'));
}
