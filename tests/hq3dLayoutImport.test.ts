import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import type { Hq3dSeedData, Hq3dSeedRoom } from '../server/hq3dLayout.ts';
import { createHq3dNewBuildingLayout, exportHq3dLayout, parseHq3dLayoutDocument } from '../server/hq3dLayoutImport.ts';

const room = (uid = 'main#1F#_#会议室'): Hq3dSeedRoom => ({
  uid,
  no: '101',
  cat: 'meeting',
  label: '会议室',
  dept: '',
  person: '',
  notes: '',
  lines: ['会议室'],
  nx: 0,
  nz: 0,
  nw: 0.4,
  nd: 0.4,
  frac: 0.16
});
const floorDocument = () => ({
  format: 'smart-office.hq3d-layout',
  schemaVersion: 1,
  scope: { kind: 'FLOOR', buildingId: 'main', floorNo: 1 },
  building: {
    id: 'main',
    name: '主楼',
    aspect: 1.4,
    aspAll: [1.4],
    floors: [{ floorNo: 1, tag: '1F', sheet: '主楼一层', rooms: [room()] }]
  }
});

describe('园区3D布局文件校验', () => {
  it('接受版本化单层文件并补齐可选字段', () => {
    const document = floorDocument();
    const parsed = parseHq3dLayoutDocument(document);
    assert.equal(parsed.scope.kind, 'FLOOR');
    assert.equal(parsed.building.floors[0].rooms[0].uid, room().uid);
    assert.deepEqual(parsed.building.floors[0].rooms[0].lines, ['会议室']);
  });

  it('拒绝越界几何、重复UID和跨楼层声明', () => {
    const geometry = floorDocument();
    geometry.building.floors[0].rooms[0].nx = 0.8;
    assert.throws(() => parseHq3dLayoutDocument(geometry), /INVALID_HQ3D_LAYOUT/);

    const duplicate = floorDocument();
    duplicate.building.floors[0].rooms.push(room());
    assert.throws(() => parseHq3dLayoutDocument(duplicate), /INVALID_HQ3D_LAYOUT/);

    const caseInsensitiveDuplicate = floorDocument();
    caseInsensitiveDuplicate.building.floors[0].rooms.push(room('main#1F#_#会议室'));
    caseInsensitiveDuplicate.building.floors[0].rooms[0].uid = 'MAIN#1F#_#会议室';
    assert.throws(() => parseHq3dLayoutDocument(caseInsensitiveDuplicate), /INVALID_HQ3D_LAYOUT/);

    const wrongFloor = floorDocument();
    wrongFloor.building.floors[0].floorNo = 2;
    assert.throws(() => parseHq3dLayoutDocument(wrongFloor), /INVALID_HQ3D_LAYOUT/);
  });

  it('新建大楼模板支持空白单层与多楼层并校验身份和范围一致性', () => {
    const single = createHq3dNewBuildingLayout({
      kind: 'NEW_BUILDING', buildingId: 'east-1', buildingName: '东楼', floorNo: 3, aspect: 1.6
    });
    assert.equal(single.scope.kind, 'NEW_BUILDING');
    assert.equal(single.building.name, '东楼');
    assert.equal(single.building.aspect, 1.6);
    assert.deepEqual(single.building.floors, [{ floorNo: 3, tag: '3F', sheet: '东楼 3F', rooms: [] }]);
    assert.deepEqual(parseHq3dLayoutDocument(single), single);

    const multiple = createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: 'west_2', buildingName: '西楼' }, [1, 2]);
    assert.deepEqual(multiple.building.floors.map(floor => floor.floorNo), [1, 2]);
    assert.deepEqual(multiple.building.aspAll, [1.4, 1.4]);
    assert.throws(() => createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: '2bad', buildingName: '错误楼栋' }), /INVALID_HQ3D_LAYOUT/);
    assert.throws(() => createHq3dNewBuildingLayout({ kind: 'NEW_BUILDING', buildingId: 'bad id', buildingName: '错误楼栋' }), /INVALID_HQ3D_LAYOUT/);

    const mismatched = structuredClone(single);
    mismatched.scope.buildingName = '另一栋楼';
    assert.throws(() => parseHq3dLayoutDocument(mismatched), /INVALID_HQ3D_LAYOUT/);
    const extraFloor = structuredClone(single);
    extraFloor.building.floors.push({ ...extraFloor.building.floors[0], floorNo: 4, tag: '4F' });
    extraFloor.building.aspAll.push(1.6);
    assert.throws(() => parseHq3dLayoutDocument(extraFloor), /INVALID_HQ3D_LAYOUT/);
  });

  it('下载的新楼文件模板保留初始楼层并允许直接追加楼层', async () => {
    const template = await exportHq3dLayout({
      kind: 'NEW_BUILDING', buildingId: 'east', buildingName: '东楼', floorNo: 2, aspect: 1.6
    });
    assert.deepEqual(template.scope, { kind: 'NEW_BUILDING', buildingId: 'east' });
    assert.equal(template.building.floors[0].floorNo, 2);
    template.building.floors.push({ floorNo: 3, tag: '3F', sheet: '东楼 3F', rooms: [] });
    template.building.aspAll.push(1.6);
    assert.deepEqual(parseHq3dLayoutDocument(template).building.floors.map(floor => floor.floorNo), [2, 3]);
  });

  it('合成264间基线可直接转换为整栋和单层导入文件', async () => {
    const data = JSON.parse(await readFile(new URL('../server/data/hq3d-floorplan.json', import.meta.url), 'utf8')) as Hq3dSeedData;
    let rooms = 0;
    for (const building of data.buildings) {
      const floors = building.floors.map((floor, index) => ({ ...floor, floorNo: index + 1, tag: `${index + 1}F` }));
      const parsed = parseHq3dLayoutDocument({
        format: 'smart-office.hq3d-layout',
        schemaVersion: 1,
        scope: { kind: 'BUILDING', buildingId: building.id },
        building: { ...building, floors }
      });
      rooms += parsed.building.floors.flatMap(floor => floor.rooms).length;
      for (const floor of floors) {
        const single = parseHq3dLayoutDocument({
          format: 'smart-office.hq3d-layout',
          schemaVersion: 1,
          scope: { kind: 'FLOOR', buildingId: building.id, floorNo: floor.floorNo },
          building: { ...building, floors: [floor] }
        });
        assert.equal(single.building.floors.length, 1);
      }
    }
    assert.equal(rooms, 264);
  });
});

import { layoutWarnings } from '../server/layoutQuality.ts';
it('同层重号和叠图需要复核，共边及跨层不报重叠', () => {
  const floor = {floorNo: 1, sheet: '1F', tag: '1F', rooms: [room('a'), {...room('b'), nx: 0.4, no:'102'}]};
  assert.deepEqual(layoutWarnings([floor, {...floor, floorNo: 2}]), []);
  floor.rooms[1].nx = 0.39;
  floor.rooms[1].no = '101';
  assert.deepEqual(layoutWarnings([floor]).map(issue => issue.code), ['OVERLAP','DUPLICATE_NUMBER']);
});

import { parseLineage, checkLineage } from '../server/spaceLineage.ts';
it('拒绝重复参与、跨层以及多对多拆合', () => {
  assert.throws(() => parseLineage([{from:['a'],to:['b','a']}]));
  assert.throws(() => parseLineage([{from:['a','b'],to:['c','d']}]));
  assert.equal(checkLineage([{from:['a'],to:['b','c']}], [
    {uid:'a',label:'A',floorNo:1,action:'RETIRE'},
    {uid:'b',label:'B',floorNo:1,action:'CREATE'},
    {uid:'c',label:'C',floorNo:2,action:'CREATE'}
  ]).length,1);
});

import { polygonArea, validatePolygon } from '../public/space-geometry.js';
it('米制图幅支持凹多边形，拒绝越界、自交和孤立边界', () => {
  const ring = [[0,0],[1,0],[1,.625],[.6,.625],[.6,1],[0,1]];
  validatePolygon(ring);
  assert.equal(Math.round(polygonArea(ring)*10*8),68);
  assert.throws(()=>validatePolygon([[0,0],[1,1],[0,1],[1,0]]));
  assert.throws(()=>validatePolygon([[0,0],[1,0],[0,2]]));
  const document:any=floorDocument();
  const floor=document.building.floors[0];
  floor.model={width:10,depth:8,source:'测试',boundaries:{missing:ring}};
  assert.throws(()=>parseHq3dLayoutDocument(document));
  floor.model.boundaries={[floor.rooms[0].uid]:ring};
  assert.throws(()=>parseHq3dLayoutDocument(document));
  Object.assign(floor.rooms[0],{nw:1,nd:1});
  assert.deepEqual(parseHq3dLayoutDocument(document).building.floors[0].model, floor.model);
});

import { containsDesk } from '../public/space-geometry.js';
it('凹形工位定位排除缺口和共用墙体',()=>{
  const shape=[[0,0],[1,0],[1,.6],[.6,.6],[.6,1],[0,1]];
  assert.equal(containsDesk(shape,.5,.8),true);
  assert.equal(containsDesk(shape,.8,.8),false);
  assert.equal(containsDesk(shape,.6,.8),false);
});
