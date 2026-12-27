import { DATABASE_NAME, IS_PRODUCTION } from '../../server/config.ts';
if(IS_PRODUCTION || !/^smart_office_test_[a-zA-Z0-9_]+$/.test(DATABASE_NAME)) throw Error('测试夹具仅限隔离测试库。演示请使用 db:demo');
import { INITIAL_RESOURCES } from '../../constants.ts';
import { applyInitialOfficeState, assertInitialStateEmpty } from '../../server/bootstrap.ts';
import { closeDbPool, mutateDb, readSnapshot } from '../../server/db.ts';

try {
  const { revision } = await readSnapshot();
  await mutateDb(db => {
    assertInitialStateEmpty(db);
    applyInitialOfficeState(db, INITIAL_RESOURCES);
  }, { expectedRevision: revision, replaceBookings: true });
  console.log('演示初始数据已写入 MySQL；新系统部署请使用 npm run db:init');
} finally {
  await closeDbPool();
}
