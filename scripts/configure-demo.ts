import {randomBytes} from 'node:crypto';
import {existsSync,writeFileSync} from 'node:fs';

if(['.env','demo/mysql/.env'].some(file=>existsSync(file)))throw Error('配置文件已存在，保留原配置。');
const password=()=>randomBytes(24).toString('hex');
const db='MYSQL_DATABASE=smart_office_demo\nMYSQL_USER=office_demo\nMYSQL_PASSWORD='+password()+'\n';
const options={flag:'wx',mode:0o600};
writeFileSync('demo/mysql/.env',db+'MYSQL_ROOT_PASSWORD='+password()+'\n',options);
writeFileSync('.env',db+'MYSQL_HOST=127.0.0.1\nMYSQL_PORT=33471\nSMART_OFFICE_DEV_AUTH=true\nSMART_OFFICE_HOST=127.0.0.1\nSMART_OFFICE_PORT=34117\n',options);
console.log('本机演示配置已生成。请妥善保管两个 .env 文件，勿提交到版本库。');
