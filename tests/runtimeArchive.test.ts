import { it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const archive=process.env.SMART_OFFICE_VERIFY_ARCHIVE;
if(archive){
  it('候选压缩包校验摘要、安装锁定依赖，在项目外以生产模式启动',async()=>{
    assert.match(archive,/^release\/smart-office-(?:rc|v\d+\.\d+\.\d+)-\d{14}\.tar\.gz$/);
    assert.match(process.env.MYSQL_DATABASE||'',/^smart_office_test_[A-Za-z0-9_]+$/);
    assert.equal(process.env.SMART_OFFICE_TEST_MYSQL,'true');
    assert.notEqual(process.env.SMART_OFFICE_VERIFY_LAYOUT,'true');
    if(existsSync('.env'))process.loadEnvFile();
    const {TestServer}=await import('./support/testServer.ts');
    const actual=createHash('sha256').update(readFileSync(archive)).digest('hex');
    assert.equal(actual,readFileSync(archive+'.sha256','utf8').split(' ')[0]);
    const dir=mkdtempSync(join(tmpdir(),'smart-office-(?:rc|v\d+\.\d+\.\d+)-'));
    const server=new TestServer(dir);
    try{
      execFileSync('tar',['-xzf',archive,'--strip-components=1','-C',dir]);
      for(const item of ['.env','.git','.wb','backups','node_modules','scripts/db/seed.ts']){
        assert.equal(existsSync(join(dir,item)),false,item);
      }
      execFileSync('npm',['ci','--include=dev','--offline','--ignore-scripts','--no-audit','--no-fund'],{cwd:dir,timeout:90000});
      if(process.env.SMART_OFFICE_VERIFY_FRESH==='true'){
        assert.match(process.env.MYSQL_DATABASE||'',/^smart_office_test_rc_empty[0-9]*$/);
        assert.equal(process.env.MYSQL_MIGRATION_HOST,'127.0.0.1');
        assert.equal(process.env.MYSQL_HOST,'127.0.0.1');
        const run=(file:string)=>execFileSync(process.execPath,['scripts/db/'+file+'.ts'],{cwd:dir,encoding:'utf8',stdio:'pipe'});
        run('migrate');
        assert.match(run('init'),/会议室 44 · 楼栋 2 · 楼层 22 · 空间 264/);
        assert.throws(()=>run('init'),/只允许在空业务数据库中执行初始化/);
        assert.equal(JSON.parse(run('verify')).ok,true);
      }
      await server.start({NODE_ENV:'production',SMART_OFFICE_DEV_AUTH:'false'});
      for(const page of ['/livez','/healthz','/','/hq3d.html','/space-desks.js','/vendor/fonts/fonts.css']){
        assert.equal((await server.request(page)).status,200,page);
      }
      assert.equal((await server.request('/api/auth/dev?userId=3')).status,404);
      assert.equal((await server.request('/api/hq3d/desks')).status,401);
      const html=await (await server.request('/')).text();
      const scripts=[...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)];
      assert.ok(scripts.length);
      for(const [,src] of scripts)assert.equal((await server.request(src)).status,200,src);
    }finally{
      await server.stop();
      rmSync(dir,{force:true,recursive:true});
    }
  });
}
