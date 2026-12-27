import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import { closeDbPool, getDbPool } from '../../server/db.ts';
import { seedHq3dLayout, type Hq3dSeedData, type Hq3dSeedRoom } from '../../server/hq3dLayout.ts';
import { createHq3dNewBuildingLayout } from '../../server/hq3dLayoutImport.ts';
import { integrationEnabled, queryTestDb, resetTestDb, TestServer } from '../support/testServer.ts';

const server = new TestServer();
let admin: Awaited<ReturnType<TestServer['login']>>;
let employee: Awaited<ReturnType<TestServer['login']>>;
let adminId = '';
let employeeId = '';

const readJson = async (response: Response) => response.json() as Promise<any>;
const call = (pathname: string, method: string, session: Awaited<ReturnType<TestServer['login']>>, body?: unknown) =>
  server.request(pathname, { method, headers: { Cookie: session.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
const exportLayout = async (buildingId: string, floorNo?: number) => {
  const params = new URLSearchParams({ scope: floorNo === undefined ? 'BUILDING' : 'FLOOR', buildingId });
  if (floorNo !== undefined) params.set('floorNo', String(floorNo));
  const response = await call(`/api/hq3d/layout/export?${params}`, 'GET', admin);
  assert.equal(response.status, 200, JSON.stringify(await readJson(response.clone())));
  return readJson(response);
};
const preflight = async (layout: unknown) => {
  const response = await call('/api/hq3d/layout/preflight', 'POST', admin, { layout });
  assert.equal(response.status, 200, JSON.stringify(await readJson(response.clone())));
  return (await readJson(response)).report;
};
const importLayout = async (layout: unknown, baselineHash: string) =>
  call('/api/hq3d/layout/import', 'POST', admin, { layout, baselineHash });
const parseUpload = async (fileName: string, buffer: Buffer, scope?: unknown) =>
  call('/api/hq3d/layout/parse', 'POST', admin, { fileName, contentBase64: buffer.toString('base64'), scope });
const createNativeFloorplan = async (buildingName = '配楼') => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('封皮').getCell('B4').value = '999封皮杂值';
  const addFloor = (name: string, rooms: Array<[string, string]>, printArea: string | undefined = 'B1:J25') => {
    const sheet = workbook.addWorksheet(name);
    for (let column = 2; column <= 10; column += 1) sheet.getColumn(column).width = 10;
    for (let row = 4; row <= 24; row += 1) sheet.getRow(row).height = 20;
    sheet.mergeCells('B1:J2');
    sheet.getCell('B1').value = name;
    rooms.forEach(([range, value]) => {
      sheet.mergeCells(range);
      sheet.getCell(range.split(':')[0]).value = value;
    });
    if (printArea) sheet.pageSetup.printArea = printArea;
    return sheet;
  };
  const first = addFloor(`${buildingName}一层`, [['B4:D6', `101\n${buildingName}101`], ['F4:G6', `102\n${buildingName}102`]]);
  first.getCell('K9').value = '999打印区域外杂值';
  addFloor(`${buildingName}二层 (部分)`, [['B4:D6', '999\n不应导入']]);
  addFloor(`${buildingName}二层（全）`, [['B4:D6', `201\n${buildingName}201`], ['F4:G6', `202\n${buildingName}202`]], undefined);
  return Buffer.from(await workbook.xlsx.writeBuffer());
};
const room = (uid: string, label: string): Hq3dSeedRoom => ({
  uid,
  no: uid.split('#').at(-2) || '',
  cat: 'meeting',
  label,
  dept: '综合管理部',
  person: '',
  notes: '',
  lines: [label],
  nx: 0.05,
  nz: 0.05,
  nw: 0.4,
  nd: 0.4,
  frac: 0.16
});
const fixture = (): Hq3dSeedData => ({
  buildings: [
    {
      id: 'main', name: '测试主楼', aspect: 1.4, aspAll: [1.4, 1.4],
      floors: [
        { sheet: '主楼一层', rooms: [room('main#1F#101#会议室', '主楼101'), room('main#1F#102#会议室', '主楼102')] },
        { sheet: '主楼二层', rooms: [room('main#2F#201#会议室', '主楼201'), room('main#2F#202#会议室', '主楼202')] }
      ]
    },
    {
      id: 'annex', name: '测试配楼', aspect: 1.2, aspAll: [1.2, 1.2],
      floors: [
        { sheet: '配楼一层', rooms: [room('annex#1F#101#会议室', '配楼101'), room('annex#1F#102#会议室', '配楼102')] },
        { sheet: '配楼二层', rooms: [room('annex#2F#201#会议室', '配楼201'), room('annex#2F#202#会议室', '配楼202')] }
      ]
    }
  ]
});
const clearHq3d = async () => {
  for (const table of ['room_presence', 'desk_assignment', 'desk_repair_owner', 'desk_repair', 'space_desk', 'space_allocation', 'hq3d_layout_version', 'hq3d_room_resource', 'hq3d_room_disposition', 'hq3d_room_maintenance', 'hq3d_room_profile', 'hq3d_room', 'hq3d_floor', 'hq3d_building']) {
    await queryTestDb(`DELETE FROM ${table}`);
  }
};
const activeRooms = async (buildingId: string, floorNo?: number) => queryTestDb<any[]>(
  `SELECT uid, floor_no, label, sort_index FROM hq3d_room
   WHERE building_id = ? AND is_active = 1${floorNo === undefined ? '' : ' AND floor_no = ?'}
   ORDER BY floor_no, sort_index, uid`,
  floorNo === undefined ? [buildingId] : [buildingId, floorNo]
);

before(async () => {
  if (!integrationEnabled) return;
  await resetTestDb();
  await clearHq3d();
  const conn = await getDbPool().getConnection();
  try {
    await seedHq3dLayout(conn, fixture());
  } finally {
    conn.release();
  }
  await server.start();
  const options = await readJson(await server.request('/api/auth/options'));
  adminId = options.users.find((user: any) => user.role.includes('SYSTEM_ADMIN'))?.id;
  employeeId = options.users.find((user: any) => user.name === '小岚')?.id;
  assert.ok(adminId && employeeId);
  [admin, employee] = await Promise.all([server.login(adminId), server.login(employeeId)]);
});

after(async () => {
  if (!integrationEnabled) return;
  await server.stop();
  await clearHq3d();
  await closeDbPool();
});

describe('园区3D整栋与单层布局导入', { skip: !integrationEnabled, concurrency: false }, () => {
  it('仅系统管理员可导出、预检和导入，快照按角色下发能力', async () => {
    const adminSnapshot = await readJson(await call('/api/hq3d/snapshot', 'GET', admin));
    const employeeSnapshot = await readJson(await call('/api/hq3d/snapshot', 'GET', employee));
    assert.equal(adminSnapshot.capabilities.canManageLayout, true);
    assert.equal(employeeSnapshot.capabilities.canManageLayout, false);

    const layout = await exportLayout('main', 1);
    assert.equal(layout.scope.kind, 'FLOOR');
    assert.equal(layout.building.floors[0].rooms.length, 2);
    assert.equal((await call('/api/hq3d/layout/export?scope=FLOOR&buildingId=main&floorNo=1', 'GET', employee)).status, 403);
    assert.equal((await call('/api/hq3d/layout/preflight', 'POST', employee, { layout })).status, 403);
    assert.equal((await call('/api/hq3d/layout/import', 'POST', employee, { layout, baselineHash: '0'.repeat(64) })).status, 403);
  });

  it('单层更新不影响邻层和其他楼栋，停用恢复保留资料、维护与稳定UID', async () => {
    const retainedUid = 'main#1F#102#会议室';
    await queryTestDb('INSERT INTO hq3d_room_profile (room_uid, label, history) VALUES (?, ?, ?)', [retainedUid, '业务覆盖名称', '[]']);
    await queryTestDb(
      `INSERT INTO hq3d_room_maintenance (id, room_uid, type, title, note, reporter, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['mnt-layout-import', retainedUid, '其他', '布局导入关联保留', '', '测试', 'open', new Date(), new Date()]
    );
    const profilePath = '/api/hq3d/rooms/' + encodeURIComponent(retainedUid);
    const update = (profile: object) => call(profilePath, 'PUT', admin, {profile});
    assert.equal((await update({areaSqm: 22})).status, 200);
    assert.equal((await update({verifyArea: 23})).status, 409);
    assert.equal((await call(profilePath, 'PUT', employee, {profile: {verifyArea: 22}})).status, 403);
    const verified = await readJson(await update({verifyArea: 22}));
    assert.equal(verified.profile.history[0].field, 'areaVerified');
    assert.equal((await readJson(await update({areaSqm: 21}))).profile.history[0].field, 'area');
    const original = await exportLayout('main', 1);
    const neighborBefore = await activeRooms('main', 2);
    const annexBefore = await activeRooms('annex');
    const changed = structuredClone(original);
    changed.building.floors[0].rooms[0].label = '主楼101已更新';
    changed.building.floors[0].rooms[0].lines = ['主楼101已更新'];
    changed.building.floors[0].rooms = changed.building.floors[0].rooms.filter((item: any) => item.uid !== retainedUid);
    changed.building.floors[0].rooms.push(room('main#1F#103#会议室', '主楼103'));

    const report = await preflight(changed);
    assert.equal(report.ok, true);
    assert.deepEqual(report.counts, { created: 1, updated: 1, unchanged: 0, restored: 0, retired: 1 });
    const imported = await importLayout(changed, report.baselineHash);
    assert.equal(imported.status, 200, JSON.stringify(await readJson(imported.clone())));
    const inventory = '/api/hq3d/layout/inventory';
    assert.equal((await call(inventory, 'GET', employee)).status, 403);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await (await call(inventory, 'GET', admin)).arrayBuffer());
    assert.deepEqual(book.worksheets.map(sheet => sheet.name), ['空间台账', '待核对', '未绑定会议室', '现场核查清单','工位盘点']);
    assert.equal(book.worksheets[0].getCell('G2').value, '主楼101已更新');
    const path = '/api/hq3d/layout/history?buildingId=main&floorNo=1';
    assert.equal((await call(path, 'GET', employee)).status, 403);
    const { versions } = await readJson(await call(path, 'GET', admin));
    const versionPath = path + '&version=' + versions[0].id;
    assert.deepEqual(await readJson(await call(versionPath + '&side=before', 'GET', admin)), original);
    assert.equal((await readJson(await call(versionPath, 'GET', admin))).building.floors[0].rooms[0].label, '主楼101已更新');
    assert.equal((await call(versionPath.replace('floorNo=1', 'floorNo=2'), 'GET', admin)).status, 404);
    assert.equal((await activeRooms('main', 1)).length, 2);
    assert.equal((await queryTestDb<any[]>('SELECT is_active FROM hq3d_room WHERE uid = ?', [retainedUid]))[0].is_active, 0);
    assert.deepEqual(await activeRooms('main', 2), neighborBefore);
    assert.deepEqual(await activeRooms('annex'), annexBefore);
    assert.equal((await queryTestDb<any[]>('SELECT label FROM hq3d_room_profile WHERE room_uid = ?', [retainedUid]))[0].label, '业务覆盖名称');
    assert.equal((await queryTestDb<any[]>('SELECT id FROM hq3d_room_maintenance WHERE room_uid = ?', [retainedUid])).length, 1);
    assert.equal((await queryTestDb<any[]>("SELECT id FROM audit_events WHERE action = 'HQ3D_LAYOUT_IMPORT'")).length, 1);

    const restored = await exportLayout('main', 1);
    restored.building.floors[0].rooms.push(original.building.floors[0].rooms.find((item: any) => item.uid === retainedUid));
    const restoreReport = await preflight(restored);
    assert.equal(restoreReport.counts.restored, 1);
    assert.equal(restoreReport.counts.retired, 0);
    assert.equal((await importLayout(restored, restoreReport.baselineHash)).status, 200);
    assert.equal((await queryTestDb<any[]>('SELECT is_active, retired_at FROM hq3d_room WHERE uid = ?', [retainedUid]))[0].is_active, 1);
    assert.equal((await queryTestDb<any[]>('SELECT room_uid FROM hq3d_room_profile WHERE room_uid = ?', [retainedUid])).length, 1);
    assert.equal((await queryTestDb<any[]>('SELECT room_uid FROM hq3d_room_maintenance WHERE room_uid = ?', [retainedUid])).length, 1);
    assert.equal((await queryTestDb<any[]>("SELECT id FROM audit_events WHERE action = 'HQ3D_LAYOUT_IMPORT'")).length, 2);
  });

  it('阻止已映射房间停用、跨范围UID移动和过期预检导入', async () => {
    const mappedUid = 'main#1F#102#会议室';
    await queryTestDb(
      `INSERT INTO hq3d_room_resource
       (room_uid, resource_id, plan_id, decision_ref, decision_basis, note, created_by, created_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [mappedUid, 'resource-layout-test', 'test-plan', 'C-01', 'TEST', '', adminId, new Date(), adminId, new Date()]
    );
    const layout = await exportLayout('main', 1);
    layout.building.floors[0].rooms = layout.building.floors[0].rooms.filter((item: any) => item.uid !== mappedUid);
    const mappedReport = await preflight(layout);
    assert.equal(mappedReport.ok, false);
    assert.ok(mappedReport.errors.some((item: any) => item.code === 'HQ3D_LAYOUT_MAPPED_ROOM_RETIREMENT'));
    const mappedImport = await importLayout(layout, mappedReport.baselineHash);
    assert.equal(mappedImport.status, 400);
    assert.equal((await readJson(mappedImport)).error, 'HQ3D_LAYOUT_MAPPED_ROOM_RETIREMENT');
    assert.equal((await queryTestDb<any[]>('SELECT is_active FROM hq3d_room WHERE uid = ?', [mappedUid]))[0].is_active, 1);
    await queryTestDb('DELETE FROM hq3d_room_resource WHERE room_uid = ?', [mappedUid]);

    const crossScope = await exportLayout('main', 1);
    crossScope.building.floors[0].rooms[0].uid = 'main#2F#201#会议室';
    const crossReport = await preflight(crossScope);
    assert.equal(crossReport.ok, false);
    assert.ok(crossReport.errors.some((item: any) => item.code === 'HQ3D_LAYOUT_UID_OUTSIDE_SCOPE'));

    const stale = await exportLayout('main', 1);
    stale.building.floors[0].rooms[0].label = '过期预检测试';
    stale.building.floors[0].rooms[0].lines = ['过期预检测试'];
    const staleReport = await preflight(stale);
    await queryTestDb('UPDATE hq3d_room SET notes = ? WHERE uid = ?', ['预检后发生变化', stale.building.floors[0].rooms[0].uid]);
    const staleImport = await importLayout(stale, staleReport.baselineHash);
    assert.equal(staleImport.status, 409);
    assert.equal((await readJson(staleImport)).error, 'HQ3D_LAYOUT_BASELINE_CHANGED');
  });

  it('整栋导入允许楼内移动并更新元数据，但不影响其他楼栋或创建预约资源', async () => {
    const layout = await exportLayout('main');
    const annexBefore = await activeRooms('annex');
    const resourcesBefore = await queryTestDb<any[]>("SELECT payload FROM office_state WHERE state_key = 'resources'");
    layout.building.name = '测试主楼新名称';
    layout.building.floors[0].sheet = '主楼一层已更新';
    const moved = layout.building.floors[0].rooms.pop();
    assert.ok(moved);
    layout.building.floors[1].rooms.push(moved);
    const report = await preflight(layout);
    assert.equal(report.ok, true);
    assert.equal(report.metadataChanged, true);
    assert.equal(report.counts.updated, 1);
    const imported = await importLayout(layout, report.baselineHash);
    assert.equal(imported.status, 200, JSON.stringify(await readJson(imported.clone())));
    assert.equal((await queryTestDb<any[]>('SELECT name FROM hq3d_building WHERE id = ?', ['main']))[0].name, '测试主楼新名称');
    assert.equal((await queryTestDb<any[]>('SELECT floor_no FROM hq3d_room WHERE uid = ?', [moved.uid]))[0].floor_no, 2);
    assert.deepEqual(await activeRooms('annex'), annexBefore);
    assert.deepEqual(await queryTestDb<any[]>("SELECT payload FROM office_state WHERE state_key = 'resources'"), resourcesBefore);

    const missingFloor = await exportLayout('main');
    missingFloor.building.floors.pop();
    missingFloor.building.aspAll.pop();
    const missingReport = await preflight(missingFloor);
    assert.equal(missingReport.ok, false);
    assert.ok(missingReport.errors.some((item: any) => item.code === 'HQ3D_LAYOUT_FLOOR_SET_CHANGED'));
  });

  it('空房间数组可清空未映射楼层且不产生空集合SQL错误', async () => {
    const layout = await exportLayout('annex', 2);
    layout.building.floors[0].rooms = [];
    const report = await preflight(layout);
    assert.equal(report.ok, true);
    assert.equal(report.counts.retired, 2);
    const imported = await importLayout(layout, report.baselineHash);
    assert.equal(imported.status, 200, JSON.stringify(await readJson(imported.clone())));
    assert.deepEqual(await activeRooms('annex', 2), []);
    assert.equal((await activeRooms('annex', 1)).length, 2);
    assert.equal((await activeRooms('main')).length, 5);
  });

  it('Excel模板可导出、编辑并通过统一解析完成预检、导入和恢复', async () => {
    const exported = await call('/api/hq3d/layout/export?scope=FLOOR&buildingId=annex&floorNo=1&format=xlsx', 'GET', admin);
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get('content-type') || '', /spreadsheetml\.sheet/);
    const originalBuffer = Buffer.from(await exported.arrayBuffer());
    assert.equal(originalBuffer.subarray(0, 2).toString(), 'PK');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(originalBuffer);
    assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['布局信息', '楼层', '房间', '填写说明']);
    workbook.getWorksheet('房间')!.addRow([
      1, 'annex#1F#103#Excel验收室', '103', 'meeting', 'Excel验收室', '验收测试', '', '隔离测试新增',
      'Excel验收室', 0.55, 0.1, 0.2, 0.2, 0.1
    ]);
    const changedBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsedResponse = await parseUpload('annex-1f.xlsx', changedBuffer);
    assert.equal(parsedResponse.status, 200, JSON.stringify(await readJson(parsedResponse.clone())));
    const parsed = await readJson(parsedResponse);
    assert.equal(parsed.sourceKind, 'EXCEL');
    assert.equal(parsed.layout.building.floors[0].rooms.length, 3);

    const report = await preflight(parsed.layout);
    assert.equal(report.ok, true);
    assert.equal(report.counts.created, 1);
    assert.equal((await importLayout(parsed.layout, report.baselineHash)).status, 200);
    assert.equal((await activeRooms('annex', 1)).length, 3);

    const restoredResponse = await parseUpload('annex-1f-original.xlsx', originalBuffer);
    const restored = await readJson(restoredResponse);
    const restoreReport = await preflight(restored.layout);
    assert.equal(restoreReport.counts.retired, 1);
    assert.equal((await importLayout(restored.layout, restoreReport.baselineHash)).status, 200);
    assert.equal((await activeRooms('annex', 1)).length, 2);
  });

  it('原生楼层图Excel支持整栋与单层识别、版本选择和既有UID预检', async () => {
    const buffer = await createNativeFloorplan();
    const singleResponse = await parseUpload('native-floorplan.xlsx', buffer, { kind: 'FLOOR', buildingId: 'annex', floorNo: 1 });
    assert.equal(singleResponse.status, 200, JSON.stringify(await readJson(singleResponse.clone())));
    const single = await readJson(singleResponse);
    assert.equal(single.sourceKind, 'EXCEL');
    assert.equal(single.layout.building.floors.length, 1);
    assert.equal(single.recognizedRooms, 2);
    assert.equal(single.createdRooms, 0);
    assert.deepEqual(single.layout.building.floors[0].rooms.map((item: any) => item.uid), [
      'annex#1F#101#会议室', 'annex#1F#102#会议室'
    ]);
    assert.ok(single.layout.building.floors[0].rooms.every((item: any) => item.no !== '999'));
    const singleReport = await preflight(single.layout);
    assert.equal(singleReport.ok, true);
    assert.equal(singleReport.counts.created, 0);
    assert.equal(singleReport.counts.retired, 0);

    const buildingResponse = await parseUpload('native-floorplan.xlsx', buffer, { kind: 'BUILDING', buildingId: 'annex' });
    assert.equal(buildingResponse.status, 200, JSON.stringify(await readJson(buildingResponse.clone())));
    const building = await readJson(buildingResponse);
    assert.equal(building.layout.building.floors.length, 2);
    assert.equal(building.layout.building.floors[1].sheet, '配楼二层（全）');
    assert.deepEqual(building.layout.building.floors[1].rooms.map((item: any) => item.no), ['201', '202']);
    assert.match(building.notices.join(''), /2F选用“配楼二层（全）”/);
    const buildingReport = await preflight(building.layout);
    assert.equal(buildingReport.ok, true);

    const wrongBuilding = await parseUpload('native-floorplan.xlsx', buffer, { kind: 'BUILDING', buildingId: 'main' });
    assert.equal(wrongBuilding.status, 400);
    assert.equal((await readJson(wrongBuilding)).error, 'INVALID_HQ3D_EXCEL');
  });
  it('统一上传接口校验管理员权限、图片范围与真实文件格式', async () => {
    const body = { fileName: 'fake.png', contentBase64: Buffer.from('not a png').toString('base64'), scope: { kind: 'FLOOR', buildingId: 'annex', floorNo: 1 } };
    assert.equal((await call('/api/hq3d/layout/parse', 'POST', employee, body)).status, 403);
    const invalid = await parseUpload('fake.png', Buffer.from('not a png'), body.scope);
    assert.equal(invalid.status, 400);
    assert.equal((await readJson(invalid)).error, 'HQ3D_LAYOUT_IMAGE_FORMAT');
    const building = await parseUpload('building.png', Buffer.from('not a png'), { kind: 'BUILDING', buildingId: 'annex' });
    assert.equal(building.status, 400);
    assert.equal((await readJson(building)).error, 'HQ3D_LAYOUT_IMAGE_SCOPE');
  });

  it('JSON可创建多楼层新楼，保留既有楼栋、不写预约资源并记录创建审计', async () => {
    const layout = createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: 'east', buildingName: '测试东楼', aspect: 1.6 }, [1, 2]);
    layout.building.floors[0].rooms.push(room('east#1F#101#会议室', '东楼101'));
    layout.building.floors[1].rooms.push(room('east#2F#201#会议室', '东楼201'));
    const mainBefore = await activeRooms('main');
    const annexBefore = await activeRooms('annex');
    const resourcesBefore = await queryTestDb<any[]>("SELECT payload FROM office_state WHERE state_key = 'resources'");

    const report = await preflight(layout);
    assert.equal(report.ok, true);
    assert.equal(report.hasChanges, true);
    assert.equal(report.metadataChanged, true);
    assert.equal(report.buildingName, '测试东楼');
    assert.equal(report.counts.created, 2);
    const imported = await importLayout(layout, report.baselineHash);
    assert.equal(imported.status, 200, JSON.stringify(await readJson(imported.clone())));

    assert.deepEqual((await queryTestDb<any[]>('SELECT floor_no FROM hq3d_floor WHERE building_id = ? ORDER BY floor_no', ['east'])).map(row => row.floor_no), [1, 2]);
    assert.deepEqual((await activeRooms('east')).map(room => room.uid), ['east#1F#101#会议室', 'east#2F#201#会议室']);
    assert.deepEqual(await activeRooms('main'), mainBefore);
    assert.deepEqual(await activeRooms('annex'), annexBefore);
    assert.deepEqual(await queryTestDb<any[]>("SELECT payload FROM office_state WHERE state_key = 'resources'"), resourcesBefore);
    assert.equal((await queryTestDb<any[]>('SELECT room_uid FROM hq3d_room_resource WHERE room_uid LIKE ?', ['east#%'])).length, 0);
    const audits = await queryTestDb<any[]>("SELECT actor_id, details FROM audit_events WHERE action = 'HQ3D_LAYOUT_IMPORT' AND entity_id = 'east'");
    assert.equal(audits.length, 1);
    assert.equal(audits[0].actor_id, adminId);
    assert.equal(audits[0].details.operation, 'CREATE_BUILDING');
    assert.equal(audits[0].details.scope.kind, 'NEW_BUILDING');
  });

  it('系统Excel模板和原生楼层图Excel均可预检并创建新楼', async () => {
    const params = new URLSearchParams({ scope: 'NEW_BUILDING', buildingId: 'excel-new', buildingName: 'Excel新楼', aspect: '1.5', floorNo: '1', format: 'xlsx' });
    const exported = await call(`/api/hq3d/layout/export?${params}`, 'GET', admin);
    assert.equal(exported.status, 200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await exported.arrayBuffer());
    workbook.getWorksheet('房间')!.addRow([
      1, 'excel-new#1F#101#模板会议室', '101', 'meeting', '模板会议室', '验收测试', '', '',
      '101\n模板会议室', 0.1, 0.1, 0.3, 0.3, 1
    ]);
    const parsedResponse = await parseUpload('excel-new.xlsx', Buffer.from(await workbook.xlsx.writeBuffer()));
    assert.equal(parsedResponse.status, 200, JSON.stringify(await readJson(parsedResponse.clone())));
    const parsed = await readJson(parsedResponse);
    assert.equal(parsed.layout.scope.kind, 'NEW_BUILDING');
    assert.equal(parsed.layout.scope.floorNo, undefined);
    assert.equal(parsed.layout.building.floors[0].rooms.length, 1);
    const report = await preflight(parsed.layout);
    assert.equal(report.ok, true);
    assert.equal((await importLayout(parsed.layout, report.baselineHash)).status, 200);
    assert.equal((await activeRooms('excel-new')).length, 1);

    const nativeResponse = await parseUpload('native-new.xlsx', await createNativeFloorplan('研发新楼'), {
      kind: 'NEW_BUILDING', buildingId: 'native-new', buildingName: '研发新楼', aspect: 1.8
    });
    assert.equal(nativeResponse.status, 200, JSON.stringify(await readJson(nativeResponse.clone())));
    const native = await readJson(nativeResponse);
    assert.deepEqual(native.layout.building.floors.map((floor: any) => floor.floorNo), [1, 2]);
    assert.equal(native.createdRooms, 4);
    assert.ok(native.layout.building.floors.flatMap((floor: any) => floor.rooms).every((room: any) => room.no !== '999'));
    const nativeReport = await preflight(native.layout);
    assert.equal(nativeReport.ok, true);
    assert.equal(nativeReport.counts.created, 4);
    assert.equal((await importLayout(native.layout, nativeReport.baselineHash)).status, 200);
    assert.equal((await activeRooms('native-new')).length, 4);
    assert.equal((await queryTestDb<any[]>('SELECT name FROM hq3d_building WHERE id = ?', ['native-new']))[0].name, '研发新楼');
  });

  it('新楼拒绝重复楼栋和全局UID冲突，预检后抢建返回409', async () => {
    const duplicate = createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: 'main', buildingName: '重复主楼' });
    const duplicateReport = await preflight(duplicate);
    assert.equal(duplicateReport.ok, false);
    assert.equal(duplicateReport.errors[0].code, 'HQ3D_LAYOUT_BUILDING_EXISTS');
    const duplicateImport = await importLayout(duplicate, duplicateReport.baselineHash);
    assert.equal(duplicateImport.status, 400);
    assert.equal((await readJson(duplicateImport)).error, 'HQ3D_LAYOUT_BUILDING_EXISTS');

    const conflict = createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: 'uid-conflict', buildingName: '冲突楼' });
    conflict.building.floors[0].rooms.push(room('main#1F#101#会议室', '不能复用'));
    const conflictReport = await preflight(conflict);
    assert.equal(conflictReport.ok, false);
    assert.equal(conflictReport.errors[0].code, 'HQ3D_LAYOUT_UID_OUTSIDE_SCOPE');
    assert.match(conflictReport.errors[0].message, /新建大楼不能复用全局UID/);
    assert.equal((await queryTestDb<any[]>('SELECT id FROM hq3d_building WHERE id = ?', ['uid-conflict'])).length, 0);

    const raced = createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: 'raced-new', buildingName: '并发新楼' });
    const racedReport = await preflight(raced);
    await queryTestDb('INSERT INTO hq3d_building (id, name, aspect, asp_all) VALUES (?, ?, ?, ?)', ['raced-new', '其他操作已创建', 1.4, '[]']);
    const racedImport = await importLayout(raced, racedReport.baselineHash);
    assert.equal(racedImport.status, 409);
    assert.equal((await readJson(racedImport)).error, 'HQ3D_LAYOUT_BASELINE_CHANGED');
    assert.equal((await queryTestDb<any[]>('SELECT name FROM hq3d_building WHERE id = ?', ['raced-new']))[0].name, '其他操作已创建');
    await queryTestDb('DELETE FROM hq3d_building WHERE id = ?', ['raced-new']);
  });

  it('新楼写入中途失败时整体回滚且员工不能创建', async () => {
    const layout = createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: 'rollback-new', buildingName: '回滚楼' });
    layout.building.floors[0].rooms.push(
      room('rollback-new#1F#101#会议室', '第一间'),
      room('rollback-new#1F#102#会议室', '触发回滚')
    );
    const report = await preflight(layout);
    assert.equal(report.ok, true);
    await queryTestDb('DROP TRIGGER IF EXISTS hq3d_layout_import_rollback_test');
    await queryTestDb(`CREATE TRIGGER hq3d_layout_import_rollback_test BEFORE INSERT ON hq3d_room FOR EACH ROW
      IF NEW.label = '触发回滚' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '隔离测试强制回滚'; END IF`);
    let imported: Response;
    try {
      imported = await importLayout(layout, report.baselineHash);
    } finally {
      await queryTestDb('DROP TRIGGER IF EXISTS hq3d_layout_import_rollback_test');
    }
    assert.equal(imported.status, 500, JSON.stringify(await readJson(imported.clone())));
    assert.equal((await queryTestDb<any[]>('SELECT id FROM hq3d_building WHERE id = ?', ['rollback-new'])).length, 0);
    assert.equal((await queryTestDb<any[]>('SELECT building_id FROM hq3d_floor WHERE building_id = ?', ['rollback-new'])).length, 0);
    assert.equal((await queryTestDb<any[]>('SELECT uid FROM hq3d_room WHERE building_id = ?', ['rollback-new'])).length, 0);
    assert.equal((await call('/api/hq3d/layout/import', 'POST', employee, { layout, baselineHash: report.baselineHash })).status, 403);
  });
});

it('空间调拨按日期查询、同日更正、并发防覆盖及权限隔离', {skip: !integrationEnabled}, async () => {
  const uid = 'allocation-test';
  await queryTestDb(`INSERT INTO hq3d_room (uid,building_id,floor_no,category,label,label_lines,nx,nz,nw,nd,frac,sort_index)
    VALUES (?, 'main', 1, 'office', '测试办公室', '[]', 0,0,0.2,0.2,0.04,50)`, [uid]);
  const directoryPath='/api/hq3d/allocation-directory';
  assert.equal((await call(directoryPath,'GET',employee)).status,403);
  const directory=await readJson(await call(directoryPath,'GET',admin));
  assert.ok(directory.people.some((u:any)=>u.id===employeeId));
  const path = '/api/hq3d/rooms/' + uid + '/allocations';
  const read = async (d: string) => readJson(await call(path+'?asOf='+d,'GET',admin));
  const first = {revision:'0', effectiveOn:'2025-01-01',allocation:'ASSIGNED', department:'工程部', reason:'初始分配'};
  const post = (body: object) => call(path,'POST',admin,body);
  assert.equal((await call(path,'GET',employee)).status,403);
  assert.equal((await call(path,'POST',employee,first)).status,403);
  assert.equal((await post({...first,effectiveOn:'2025-02-29'})).status,400);
  assert.equal((await post({...first,allocation:'VACANT'})).status,400);
  assert.equal((await post({...first,personId:'absent-person'})).status,409);
  const concurrent = await Promise.all([post(first),post(first)]);
  assert.deepEqual(concurrent.map(r => r.status).sort(), [201,409]);
  assert.equal((await read('2024-12-31')).current,null);
  const initial = await read('2025-01-01');
  assert.equal(initial.current.department,'工程部');
  const vacant = {allocation:'VACANT',effectiveOn:'2025-03-01',revision:initial.revision,reason:'迁出'};
  assert.equal((await post(vacant)).status,201);
  assert.equal((await read('2025-02-28')).current.department,'工程部');
  const next = await read('2025-03-01');
  assert.equal(next.current.allocation,'VACANT');
  assert.equal((await post({...vacant,allocation:'RESERVED',revision:next.revision})).status,201);
  const corrected = await read('2025-03-01');
  assert.equal(corrected.current.allocation,'RESERVED');
  assert.equal(corrected.history.length,3);
  assert.equal((await post({...first,revision:corrected.revision,effectiveOn:'2099-01-01'})).status,201);
  const snapshot = await readJson(await call('/api/hq3d/snapshot','GET',employee));
  assert.equal(snapshot.allocations[uid].allocation,'RESERVED');
  assert.equal(snapshot.allocations[uid].reason,undefined);
  const assignee = directory.people.find((person:any)=>person.id===employeeId);
  const state = await read('2099-01-01');
  const assigned = await post({...first,personId:employeeId,person:'伪造姓名',effectiveOn:'2099-01-02',revision:state.revision});
  assert.equal(assigned.status,201);
  const linked = await read('2099-01-02');
  assert.equal(linked.current.personId,employeeId);
  assert.equal(linked.current.person,assignee.name);
  assert.equal(linked.current.department,assignee.department);
  assert.equal((await call('/api/hq3d/rooms/'+uid,'PUT',admin,{profile:{dept:'其他部门'}})).status,409);
  assert.equal((await queryTestDb<any[]>("SELECT id FROM audit_events WHERE action='SPACE_ALLOCATION'")).length,5);
  const layout = await exportLayout('main', 1);
  layout.building.floors[0].rooms = layout.building.floors[0].rooms.filter((room: any) => room.uid !== uid);
  const report = await preflight(layout);
  assert.ok(report.errors.some((issue: any) => issue.code === 'HQ3D_ALLOCATION_ACTIVE'));
  assert.equal((await importLayout(layout,report.baselineHash)).status,400);
  if (process.env.SMART_OFFICE_VERIFY_ALLOCATION_UI === 'true') {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL, args:['--enable-unsafe-swiftshader']});
    try {
      const page = await browser.newPage({viewport:{width:1440,height:900}});
      page.setDefaultTimeout(12000);
      await page.request.get(server.baseUrl + '/api/auth/dev?userId=' + encodeURIComponent(adminId));
      await page.goto(server.baseUrl + '/hq3d.html');
      await page.locator('#layoutMenu summary').waitFor();
      await page.locator('#q').fill('测试办公室');
      await page.locator('#results .r').first().click();
      await page.getByRole('button',{name:'空间调拨与历史'}).click();
      await page.locator('#assignment section input').fill('2025-02-01');
      await page.locator('#assignment section p').filter({hasText:'工程部'}).waitFor();
      await page.locator('#assignment select[name=allocation]').selectOption('VACANT');
      await page.locator('#assignment input[name=reason]').fill('浏览器测试腾退');
      page.once('dialog', dialog => dialog.accept());
      const response = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST');
      const reloaded = page.waitForEvent('load');
      await page.getByRole('button',{name:'确认调拨'}).click();
      await reloaded;
      assert.equal((await response).status(),201);
      assert.equal((await read('2025-03-01')).current.allocation,'RESERVED');
      assert.equal((await readJson(await call(path,'GET',admin))).current.allocation,'VACANT');
      assert.equal((await preflight(layout)).ok,false);
      await page.goto(server.baseUrl + '/hq3d.html?buildingId=main&floorNo=1&roomUid='+uid);
      await page.locator('#dList').filter({hasText:'空置'}).waitFor();
      await page.locator('#layoutMenu summary').click();
      await page.locator('#planOpen').click();
      await page.locator('#planRoom, #saveErr').first().waitFor();
      assert.equal(await page.locator('#planRoom').count(),1,await page.locator('#saveErr').allTextContents().then(parts=>parts.join(' ')));
      await page.locator('#planRoom').selectOption(uid);
      await page.locator('#planLayer').selectOption('dept');
      await page.locator('#planLayer').selectOption('occ');
      assert.match(await page.locator('#planLegend').innerText(),/空置/);
      await page.locator('#planLayer').selectOption('rate');
      await page.locator('#planLegend').filter({hasText:'前30天'}).waitFor();
      await page.locator('#planLayer').selectOption('edit');
      await page.locator('#planStudio summary').click();
      const roomCount=await page.locator('#planRoom option').count();
      await page.locator('#cutX').click();
      assert.equal(await page.locator('#planRoom option').count(),roomCount+1);
      await page.locator('#undoRelation').click();
      assert.equal(await page.locator('#planRoom option').count(),roomCount);
      await page.locator('#planStudio summary').click();
      await page.locator('#planWidth').fill('50');
      await page.locator('#planDepth').fill('40');
      await page.locator('#planSource').fill('隔离库校准测试');
      assert.match(await page.locator('#planArea').innerText(),/80.00/);
      await page.locator('#planStudio [data-add="0"]').click();
      const vertex = page.locator('#planStudio [data-point="1"]');
      const box=await vertex.boundingBox();
      assert.ok(box);
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
      await page.mouse.down();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2+18,{steps:4});
      await page.mouse.up();
      assert.doesNotMatch(await page.locator('#planArea').innerText(),/80.00/);
      page.once('dialog', dialog => dialog.accept());
      const saved=page.waitForResponse(r=>r.url().endsWith('/layout/import'));
      await page.locator('#planApply').click();
      assert.equal((await saved).status(),200);
      await page.locator('#dList').filter({hasText:'几何计算'}).waitFor();
      const updated=await exportLayout('main',1);
      assert.equal(updated.building.floors[0].model.boundaries[uid].length,5);
      assert.equal((await preflight(updated)).hasChanges,false);
      delete updated.building.floors[0].model;
      assert.equal((await preflight(updated)).ok,false);
    } finally { await browser.close(); }
  }
});

it('拆合只允许同层停用到全新空间，历史版本保留继承关系', {skip:!integrationEnabled}, async () => {
  const layout = await exportLayout('main', 1);
  const floor = layout.building.floors[0];
  const source = floor.rooms.find((item:any) => item.uid !== 'allocation-test');
  assert.ok(source);
  const target = ['split-left','split-right'];
  floor.rooms = floor.rooms.filter((item:any) => item.uid !== source.uid);
  floor.rooms.push(...target.map((uid,i) => ({...source,uid,nx:i*0.2,nw:0.2})));
  layout.lineage = [{from:['missing'],to:target}];
  assert.equal((await preflight(layout)).ok,false);
  layout.lineage = [{from:[source.uid],to:target}];
  const split = await preflight(layout);
  assert.equal(split.ok,true,JSON.stringify(split.errors));
  assert.equal((await importLayout(layout,split.baselineHash)).status,200);
  const path = '/api/hq3d/layout/history?buildingId=main&floorNo=1';
  const {versions} = await readJson(await call(path,'GET',admin));
  assert.equal(Number(versions[0].relations),1);
  const published = await readJson(await call(path+'&version='+versions[0].id,'GET',admin));
  assert.deepEqual(published.lineage,layout.lineage);
  floor.rooms = floor.rooms.filter((item:any) => !target.includes(item.uid));
  floor.rooms.push({...source,uid:'combined'});
  layout.lineage = [{from:target,to:['combined']}];
  const merge = await preflight(layout);
  assert.equal(merge.ok,true,JSON.stringify(merge.errors));
  assert.equal((await importLayout(layout,merge.baselineHash)).status,200);
});

it('工位定位、越界保护、差异整改、解除及审计', {skip:!integrationEnabled},async()=>{
  const endpoint='/api/hq3d/desks';
  assert.equal((await call(endpoint,'GET',employee)).status,403);
  const {desks}=await readJson(await call(endpoint,'GET',admin));
  assert.ok(desks.length);
  const resourceId=desks[0].resourceId;
  const label=await readJson(await call(endpoint+'/label','POST',admin,{resourceId}));
  assert.match(label.image,/^data:image\/png;base64,/);
  assert.equal(new URLSearchParams(new URL(label.link).hash.slice(1)).get('desk'),resourceId);
  assert.equal((await call(endpoint+'/label','POST',employee,{resourceId})).status,403);
  const place={resourceId,roomUid:'allocation-test',x:.1,y:.1,action:'PLACE',revision:0};
  const post=(body:object)=>call(endpoint,'POST',admin,body);
  assert.equal((await call(endpoint,'POST',employee,place)).status,403);
  assert.equal((await post({...place,x:.8})).status,400);
  assert.equal((await post(place)).status,200);
  assert.equal((await post(place)).status,409);
  const layout=await exportLayout('main',1);
  const floor=layout.building.floors[0];
  const room=floor.rooms.find((r:any)=>r.uid===place.roomUid);
  if(floor.model)delete floor.model.boundaries[room.uid];
  room.nx=.4;
  assert.ok((await preflight(layout)).errors.some((e:any)=>e.code==='DESK_LOCATION_CONFLICT'));
  const check={resourceId,action:'CHECK',inspection:'ISSUE',revision:1};
  assert.equal((await post(check)).status,400);
  assert.equal((await post({...check,note:'显示器缺失'})).status,200);
  const operations=async()=>readJson(await call(endpoint,'GET',admin));
  assert.equal((await operations()).repairs[0].issue,'显示器缺失');
  const repair=(await operations()).repairs[0];
  const assignRepair=(session:typeof admin,dueAt:string)=>call(endpoint+'/repair','POST',session,{id:repair.id,revision:2,userId:employeeId,dueAt});
  const deadline=new Date(Date.now()+1500).toISOString();
  assert.equal((await assignRepair(employee,deadline)).status,403);
  assert.equal((await assignRepair(admin,new Date(0).toISOString())).status,400);
  assert.equal((await assignRepair(admin,deadline)).status,200);
  assert.equal((await assignRepair(admin,new Date(Date.now()+60000).toISOString())).status,409);
  assert.equal((await operations()).repairs[0].ownerId,employeeId);
  for(let i=0;i<50;i++){
    const notices=await queryTestDb<any[]>("SELECT id FROM notifications WHERE user_id=? AND id LIKE 'repair-due-%'",[employeeId]);
    if(notices.length)break;
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  assert.equal((await queryTestDb<any[]>("SELECT id FROM notifications WHERE user_id=? AND id LIKE 'repair-due-%'",[employeeId])).length,1);
  assert.equal((await post({...check,inspection:'MATCH',revision:3,note:'已补齐'})).status,200);
  assert.equal((await operations()).repairs.length,0);
  assert.equal((await operations()).resolved,1);
  const assign=(items:any[])=>call(endpoint+'/assign','POST',admin,{items,note:'部门搬迁'});
  const fixed={resourceId,revision:4,userId:adminId};
  assert.equal((await assign([fixed,{resourceId:'missing',revision:1,userId:employeeId}])).status,404);
  assert.equal((await operations()).assignments.length,0);
  assert.equal((await assign([fixed])).status,200);
  assert.equal((await assign([fixed])).status,409);
  assert.equal((await call('/api/bookings','POST',employee,{booking:{resourceId,startTime:'2030-01-01',endTime:'2030-01-02'}})).status,409);
  assert.equal((await post({action:'REMOVE',resourceId,revision:5,note:'搬迁'})).status,409);
  assert.equal((await assign([{resourceId,revision:5,userId:''}])).status,200);
  assert.equal((await post({action:'REMOVE',resourceId,revision:6,note:'搬迁'})).status,200);
  const historyPath=endpoint+'/history?resourceId='+encodeURIComponent(resourceId);
  assert.equal((await call(historyPath,'GET',employee)).status,403);
  assert.equal((await readJson(await call(historyPath,'GET',admin))).history.length,7);
  assert.equal((await queryTestDb<any[]>("SELECT id FROM audit_events WHERE entity_type='SPACE_DESK'")).length,7);
  if(process.env.SMART_OFFICE_VERIFY_ALLOCATION_UI==='true'){
    const {chromium}=await import('@playwright/test');
    const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL,args:['--enable-unsafe-swiftshader']});
    try {
      const page=await browser.newPage({viewport:{width:1440,height:960}});
      page.setDefaultTimeout(10000);
      await page.request.get(server.baseUrl+'/api/auth/dev?userId='+encodeURIComponent(adminId));
      await page.goto(label.link);
      await page.locator('#deskResource').waitFor();
      assert.equal(await page.locator('#deskResource').inputValue(),'0');
      await page.locator('#deskCode').click();
      await page.locator('#deskDetails img').waitFor();
      await page.locator('#deskHistory').click();
      await page.locator('#deskDetails').filter({hasText:'已补齐'}).waitFor();
      await page.locator('#deskFloor').selectOption({label:layout.building.name+' · '+floor.tag});
      const map=page.locator('#planStudio svg');
      const click=await map.evaluate(svg=>{
        const view=(svg as SVGSVGElement).viewBox.baseVal;
        const pos=new DOMPoint(100,(view.height-36)*.1).matrixTransform((svg as SVGSVGElement).getScreenCTM()!);
        return {x:pos.x,y:pos.y};
      });
      await page.mouse.click(click.x,click.y);
      page.once('dialog',d=>d.accept());
      await page.locator('#placeDesk').click();
      await page.locator('#planStudio output').filter({hasText:'已保存'}).waitFor();
      await page.locator('#deskNote').fill('现场复核');
      page.once('dialog',d=>d.accept());
      await page.locator('#matchDesk').click();
      await page.locator('#deskResource option').filter({hasText:'已核对'}).first().waitFor({state:'attached'});
      await page.locator('#planStudio summary').filter({hasText:'固定工位'}).click();
      await page.locator('#moveRows select').first().selectOption(employeeId);
      await page.locator('#moveNote').fill('测试部门调整');
      page.once('dialog',d=>d.accept());
      await page.locator('#submitMove').click();
      await page.locator('#planStudio details output').filter({hasText:'已调整'}).waitFor();
      assert.equal((await operations()).assignments[0].userId,employeeId);
    } finally { await browser.close(); }
  }
});

it('现场感知按设备绑定、重复去重、超时未知与撤销', {skip:!integrationEnabled},async()=>{
  const created=await readJson(await call('/api/devices','POST',admin,{resourceId:'r1',name:'测试感知终端'}));
  const send=(observedAt:number,occupied:boolean)=>server.request('/api/device/presence',{method:'POST',
    headers:{Authorization:'Bearer '+created.token},body:JSON.stringify({observedAt,occupied,resourceId:'r2'})});
  const time=Date.now()-150000;
  assert.equal((await send(time-400000,true)).status,400);
  assert.equal((await readJson(await send(time,true))).accepted,true);
  assert.equal((await readJson(await send(time,true))).accepted,false);
  const snapshot=async()=>readJson(await call('/api/monitoring/meeting-rooms/snapshot','GET',admin));
  const room=async()=>(await snapshot()).meetingRooms.find((r:any)=>r.resourceId==='r1');
  assert.equal((await room()).presence,'PRESENT');
  assert.equal((await room()).occupiedMinutes>=2,true);
  assert.equal((await snapshot()).meetingRooms.find((r:any)=>r.resourceId==='r2').presence,'UNKNOWN');
  await queryTestDb('UPDATE room_presence SET observed_ms=observed_ms-600000');
  assert.equal((await room()).presence,'UNKNOWN');
  assert.equal((await room()).idleMinutes,0);
  assert.equal((await send(Date.now()-1000,false)).status,200);
  assert.equal((await room()).presence,'EMPTY');
  assert.equal((await call('/api/devices/'+created.device.id+'/revoke','POST',admin,{})).status,200);
  assert.equal((await send(Date.now()-500,true)).status,401);
  assert.equal((await room()).presence,'UNKNOWN');
});
