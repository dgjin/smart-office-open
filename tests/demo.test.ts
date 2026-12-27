import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { campus } from '../utils/campus.ts';
import { INITIAL_USERS } from '../constants.ts';
import type { Hq3dSeedData } from '../server/hq3dLayout.ts';
import type { Resource } from '../types.ts';

const load = (file:string) => JSON.parse(readFileSync('server/data/' + file + '.json', 'utf8'));
const campusData:Hq3dSeedData = load('hq3d-floorplan');
const resources:Resource[] = load('meeting-rooms');
const buildings = Object.entries(campus.buildings);

test('the public sample has synthetic identifiers, consistent geometry and one resource per meeting room', () => {
  assert.ok(INITIAL_USERS.every(user => user.email.endsWith('@example.invalid')));
  const ids = new Set<string>();
  const meetingKeys = new Set<string>();
  assert.equal(campusData.buildings.length, buildings.length);
  for (const [key, settings] of buildings) {
    const building = campusData.buildings.find(b => b.id === key.toLowerCase());
    assert.ok(building);
    assert.equal(building.name, settings.name);
    assert.equal(building.floors.length, settings.floors);
    assert.equal(building.aspect, settings.aspect);
    for (const [index, floor] of building.floors.entries()) {
      assert.equal(floor.rooms.length, 12);
      for (const [i, room] of floor.rooms.entries()) {
        assert.match(room.uid, /^demo-[a-z]+-\d{2}-\d{2}$/);
        assert.ok(!ids.has(room.uid) && !room.person);
        ids.add(room.uid);
        assert.ok(room.nx >= 0 && room.nz >= 0 && room.nw > 0 && room.nd > 0);
        assert.ok(room.nx + room.nw <= 1 && room.nz + room.nd <= 1);
        for (const other of floor.rooms.slice(i+1)) {
          assert.ok(room.nx + room.nw <= other.nx || other.nx + other.nw <= room.nx ||
                    room.nz + room.nd <= other.nz || other.nz + other.nd <= room.nz, room.uid);
        }
        if (room.cat === 'meeting') meetingKeys.add([key, index+1, room.no].join('/'));
      }
    }
  }
  assert.equal(new Set(resources.map(r => r.id)).size, resources.length);
  for (const r of resources) {
    assert.equal(r.campus, campus.name);
    assert.ok(meetingKeys.delete([r.building, r.floor, r.roomNumber].join('/')), r.id);
  }
  assert.equal(meetingKeys.size, 0);
});

if (process.env.SMART_OFFICE_VERIFY_DEMO === 'true') {
  test('本地演示站点可登录、打开工作台和浏览楼层', {timeout: 45000}, async () => {
    assert.match(readFileSync('.env','utf8'), /^MYSQL_DATABASE=smart_office_demo$/m);
    const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome'});
    try {
      const page = await browser.newPage({
        baseURL:'http://127.0.0.1:34117', viewport:{width:1440,height:900}, timezoneId:'Asia/Shanghai'
      });
      const errors:string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('/');
      await page.locator('.login-account-name').first().waitFor({timeout:10000});
      assert.equal(await page.locator('.login-account-name').count(), 9);
      await page.locator('.login-account-name').filter({hasText:'演示管理员'}).click();
      await page.locator('.studio-app').waitFor({timeout:10000});
      const data = await (await page.request.get('/api/workspace')).json();
      assert.equal(data.users.length,9);
      assert.ok(data.users.every((u:{email:string})=>u.email.endsWith('@example.invalid')));
      assert.equal(data.bookings.length,274);
      assert.equal(data.resources.length,resources.length+24);
      const spatial = await (await page.request.get('/api/hq3d/snapshot')).json();
      assert.equal(Object.keys(spatial.resourceMappings).length,resources.length);
      mkdirSync('.wb/reports',{recursive:true});
      await page.locator('.executive-metric').first().waitFor({timeout:10000});
      await page.screenshot({path:'.wb/reports/demo-workspace.png',animations:'disabled'});
      await page.goto('/hq3d.html?buildingId=main&floorNo=2&theme=ocean');
      await page.locator('.fitem').first().waitFor({timeout:10000});
      await page.locator('.fitem').filter({hasText: /^2F/}).waitFor({timeout:5000});
      await page.waitForTimeout(1500);
      await page.screenshot({path:'.wb/reports/demo-campus.png',animations:'disabled'});
      for (const [name, menu, text] of [
        ['审批负责人','审批工作台','联合工作坊'],
        ['小禾','服务工单','新成员交流会'],
        ['小岚','我的申请','联合工作坊']
      ]) {
        await page.context().clearCookies();
        await page.goto('/');
        await page.locator('.login-account-name').filter({hasText:name}).click({timeout:5000});
        await page.getByRole('button',{name:menu,exact:true}).click({timeout:5000});
        await page.getByText(text,{exact:false}).first().waitFor({timeout:5000});
      }
      assert.deepEqual(errors,[]);
    } finally {
      await browser.close();
    }
  });
}
