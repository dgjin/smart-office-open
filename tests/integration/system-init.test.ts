import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { closeDbPool, readSnapshot } from '../../server/db.ts';
import { integrationEnabled, queryTestDb, resetTestDb } from '../support/testServer.ts';

const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '../..');
const runInit = () => exec(process.execPath, ['scripts/db/init.ts'], {
  cwd: root,
  env: { ...process.env, NODE_ENV: 'development' },
  timeout: 30_000
});

const readStoredState = async () => ({
  revision: await queryTestDb<any[]>('SELECT revision FROM office_snapshot_meta WHERE id = 1'),
  collections: await queryTestDb<any[]>('SELECT state_key, payload FROM office_state ORDER BY state_key'),
  rooms: await queryTestDb<any[]>('SELECT uid, building_id, floor_no, label, is_active FROM hq3d_room ORDER BY uid')
});

describe('正式空库初始化', { skip: !integrationEnabled, concurrency: false }, () => {
  before(async () => {
    await resetTestDb('empty');
    // Reproduce the state of a freshly migrated database before db:init.
    const {readFile} = await import('node:fs/promises');
    await queryTestDb(await readFile(path.join(root,'server/migrations/007_resource_domain_expand.sql'),'utf8'));
  });

  after(async () => {
    await resetTestDb();
    await closeDbPool();
  });

  it('一次写入正式资源、默认配置和园区3D，重复执行拒绝且不改变数据', async () => {
    const { stdout } = await runInit();
    assert.match(stdout, /会议室 44 · 楼栋 2 · 楼层 22 · 空间 264/);

    const { db, revision } = await readSnapshot();
    assert.equal(revision, 2);
    assert.equal(db.resources?.length, 44);
    assert.equal(db.resources?.filter(resource => resource.status === 'AVAILABLE').length, 41);
    assert.equal(db.resources?.filter(resource => resource.status === 'PENDING').length, 2);
    assert.equal(db.bookings?.length, 0);
    assert.equal(db.roles?.length, 7);
    assert.equal(db.users?.length, 3);
    assert.equal(db.departments?.length, 7);
    assert.equal(db.ruleVersions?.length, 1);
    assert.equal(db.workflowVersions?.length, 4);
    assert.equal(db.approvalRuleSetVersions?.[0].rules.length, 5);
    assert.equal(db.serviceCatalog?.length, 13);
    assert.equal(db.serviceAreas?.[0].resourceIds.length, 44);

    const counts = await queryTestDb<any[]>(`SELECT
      (SELECT COUNT(*) FROM hq3d_building) AS buildings,
      (SELECT COUNT(*) FROM hq3d_floor) AS floors,
      (SELECT COUNT(*) FROM hq3d_room) AS rooms,
      (SELECT COUNT(*) FROM hq3d_room WHERE is_active = 1) AS active_rooms,
      (SELECT COUNT(*) FROM hq3d_room WHERE category IN ('office', 'open', 'exec')) AS office_rooms,
      (SELECT COUNT(*) FROM bookings) AS bookings`);
    assert.deepEqual(counts.map(row => ({
      buildings: Number(row.buildings), floors: Number(row.floors), rooms: Number(row.rooms),
      activeRooms: Number(row.active_rooms), officeRooms: Number(row.office_rooms), bookings: Number(row.bookings)
    })), [{ buildings: 2, floors: 22, rooms: 264, activeRooms: 264, officeRooms: 132, bookings: 0 }]);

    const beforeRetry = await readStoredState();
    await assert.rejects(runInit(), error => {
      assert.match(String((error as { stderr?: string }).stderr || error), /只允许在空业务数据库中执行初始化/);
      return true;
    });
    assert.deepEqual(await readStoredState(), beforeRetry);
  });

  it('演示数据包含可操作的业务场景，并拒绝覆盖已有记录', async () => {
    await resetTestDb('empty');
    const runDemo = () => exec(process.execPath, ['scripts/db/init.ts', '--demo'], {
      cwd: root, env: { ...process.env, NODE_ENV: 'development' }, timeout: 30_000
    });
    await runDemo();
    const { db } = await readSnapshot();
    assert.equal(db.users?.length, 9);
    assert.equal(db.bookings?.length, 274);
    assert.equal(db.bookings?.filter(item => item.status === 'PENDING').length, 1);
    assert.equal(db.workOrders?.length, 1);
    assert.equal(db.usageFacts?.length, 265);
    for (const [table, count] of Object.entries({
      hq3d_room_resource: 44, space_allocation: 132, space_desk: 24, desk_assignment: 3, desk_repair: 1
    })) {
      const [row] = await queryTestDb<any[]>('SELECT COUNT(*) AS n FROM ' + table);
      assert.equal(Number(row.n), count, table);
    }
    const areas = await queryTestDb<any[]>('SELECT COUNT(*) AS n FROM hq3d_floor WHERE area_total > 0');
    assert.equal(Number(areas[0].n), 22);
    const state = await readStoredState();
    await assert.rejects(runDemo(), /只允许在空业务数据库中执行初始化/);
    assert.deepEqual(await readStoredState(), state);
  });
});
