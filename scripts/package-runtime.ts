import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { stageRuntime } from './runtime-files.ts';

if(process.env.SMART_OFFICE_PACKAGE_RUNTIME==='true'){
  mkdirSync('release',{recursive:true});
  const staging=mkdtempSync('release/.stage-');
  const version=JSON.parse(readFileSync('package.json','utf8')).version;
  const name='smart-office-'+(version==='0.0.0'?'rc':'v'+version)+'-'+new Date().toISOString().replace(/[^0-9]/g,'').slice(0,14);
  const archive=join('release',name+'.tar.gz');
  try{
    stageRuntime(join(staging,name));
    execFileSync('tar',['-czf',archive,'-C',staging,name],{env:{...process.env,COPYFILE_DISABLE:'1'}});
    const hash=createHash('sha256').update(readFileSync(archive)).digest('hex');
    writeFileSync(archive+'.sha256',hash+'  '+basename(archive)+'\n');
    console.log(archive,hash);
  }finally{
    rmSync(staging,{recursive:true,force:true});
  }
}
