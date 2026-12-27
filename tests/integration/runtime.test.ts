import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { stageRuntime } from '../../scripts/runtime-files.ts';
import { integrationEnabled, TestServer } from '../support/testServer.ts';

it('生产交付目录可独立加载服务和楼层模块，强制关闭开发登录', {skip:!integrationEnabled},async()=>{
  const dir=mkdtempSync(process.cwd()+'/.wb-runtime-');
  const server=new TestServer(dir);
  try{
    stageRuntime(dir);
    for(const file of ['.env','.wb','backups','scripts/db/seed.ts','scripts/db/seed-hq3d.ts']){
      assert.equal(existsSync(dir+'/'+file),false,file);
    }
    await server.start({NODE_ENV:'production',SMART_OFFICE_DEV_AUTH:'true'});
    const options=await (await server.request('/api/auth/options')).json();
    assert.equal(options.development,false);
    assert.deepEqual(options.users,[]);
    assert.equal((await server.request('/api/auth/dev?userId=test')).status,404);
    assert.equal((await server.request('/api/hq3d/desks')).status,401);
    for(const page of ['/','/hq3d.html','/space-geometry.js','/space-editor.js','/desk-move.js','/space-desks.js']){
      const response=await server.request(page);
      assert.equal(response.status,200,page);
      assert.match(response.headers.get('cache-control')||'',/no-cache|no-store/);
    }
  }finally{
    await server.stop();
    rmSync(dir,{recursive:true,force:true});
  }
});
