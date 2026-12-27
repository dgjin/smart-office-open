import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export function stageRuntime(target:string){
  mkdirSync(target,{recursive:true});
  const paths=['dist','server','utils','public/space-geometry.js','constants.ts','helpCatalog.ts',
    'types.ts','package-lock.json','.env.example','scripts/auth','scripts/db',
    'docs','README.md','CONTRIBUTING.md','LICENSE','THIRD_PARTY.md'];
  const excluded=new Set(['seed.ts','seed-hq3d.ts']);
  for(const path of paths){
    cpSync(path,join(target,path),{recursive:true,filter:file=>{
      const name=basename(file);
      return (!name.startsWith('.') || name==='.env.example') && !excluded.has(name);
    }});
  }
  const pkg=JSON.parse(readFileSync('package.json','utf8'));
  const lock=JSON.parse(readFileSync('package-lock.json','utf8'));
  lock.version=lock.packages[''].version=pkg.version;
  writeFileSync(join(target,'package-lock.json'),JSON.stringify(lock,null,2)+'\n');
  const allowed=['start','db:migrate','db:status','db:verify','db:init','db:backup','db:restore','db:drill','auth:bind','auth:bootstrap'];
  pkg.scripts=Object.fromEntries(allowed.map(key=>[key,pkg.scripts[key]]));
  writeFileSync(join(target,'package.json'),JSON.stringify(pkg,null,2)+'\n');
}
