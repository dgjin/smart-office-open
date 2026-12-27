// Read-only inventory export for administrators with local database access.
import { mkdir, writeFile } from 'node:fs/promises';
import { closeDbPool, readDb } from '../../server/db.ts';
import { getHq3dSnapshot } from '../../server/hq3d.ts';
import { inventoryWorkbook, spaceInventory } from '../../server/spaceInventory.ts';

try {
  const [snapshot, db] = await Promise.all([getHq3dSnapshot(), readDb()]);
  const resources = db.resources || [];
  const path = '.wb/reports/space-inventory-' + Date.now() + '.xlsx';
  await mkdir('.wb/reports', { recursive: true });
  await writeFile(path, new Uint8Array(await inventoryWorkbook(snapshot, resources)), { flag:'wx', mode:0o600 });
  const {rooms, unbound} = spaceInventory(snapshot, resources);
  const issues = new Map<string, number>();
  for (const room of rooms) {
    for (const issue of room.待核对.split('、').filter(Boolean)) issues.set(issue, (issues.get(issue) || 0) + 1);
  }
  console.log({path, spaces:rooms.length, mapped:rooms.filter(r => r.资源ID).length, unbound:unbound.length,
    verified:rooms.filter(r => r.核定平方米 != null).length, issues:Object.fromEntries(issues)});
  console.table(rooms.filter(r => /不符|待确认|前缀/.test(r.待核对)).map(r => [r.楼栋ID,r.楼层号,r.房号,r.资源房号,r.待核对]));
  console.table(snapshot.buildings.flatMap(b => b.floors.map(f => {
    const rows = rooms.filter(r => r.楼栋ID === b.id && r.楼层号 === f.floorNo);
    return {building:b.id, floor:f.floorNo, rooms:rows.length, categories:new Set(rows.map(r => r.类别)).size,
      offices:rows.filter(r => r.分配状态).length, mapped:rows.filter(r => r.资源ID).length};
  })).filter(row => row.offices && row.mapped).sort((a,b) => b.categories - a.categories).slice(0,5));
} finally {
  await closeDbPool();
}
