import { deskOperations } from './deskAssignment.ts';
import { listDesks } from './spaceDesk.ts';
import ExcelJS from 'exceljs';
import type { Resource } from '../types.ts';
import type { Hq3dSnapshot } from './hq3d.ts';
import { buildOfficeMonitoring } from './monitoring.ts';

export function spaceInventory(snapshot: Hq3dSnapshot, resources: Resource[]) {
  const offices = new Map(buildOfficeMonitoring(snapshot).map(item => [item.uid, item]));
  const byId = new Map(resources.map(resource => [resource.id, resource]));
  const bound = new Set<string>();
  const rooms = snapshot.buildings.flatMap(building => building.floors.flatMap(floor => floor.rooms.map(room => {
    const profile = snapshot.profiles[room.uid];
    const office = offices.get(room.uid);
    const id = snapshot.resourceMappings[room.uid]?.resourceId;
    const resource = byId.get(id);
    const disposition = snapshot.dispositions[room.uid]?.disposition;
    const category = profile?.category ?? room.cat;
    const area = profile?.areaSqm;
    const annotation = [room.notes, room.label, ...room.lines].join(' ').match(/(\d+(?:\.\d+)?)\s*(?:㎡|m2|m²|平方米|平米)/i);
    const drawingArea = annotation ? Number(annotation[1]) : null;
    const latest = profile?.history.find(h => h.field === 'area' || h.field === 'areaVerified');
    const verified = latest?.field === 'areaVerified' && Number(latest.to) === area && Number(area) > 0;
    const issues: string[] = [];
    if (id) {
      if (!resource) issues.push('资源不存在');
      if (bound.has(id)) issues.push('资源重复绑定');
      if (resource?.building && ['main', 'annex'].includes(building.id) && resource.building.toLowerCase() !== building.id) issues.push('楼栋不符');
      if (resource?.floor != null && resource.floor !== floor.floorNo) issues.push('楼层不符');
      if (room.no && resource?.roomNumber && resource.roomNumber !== room.no) {
        const prefixed = resource.roomNumber.endsWith(room.no);
        issues.push(prefixed ? '房号前缀差异' : '房号不符');
      }
      if (disposition === 'DISPLAY_ONLY') issues.push('展示空间绑定资源');
      bound.add(id);
    } else if (disposition === 'BOOKABLE_CANDIDATE' || (category === 'meeting' && !disposition)) {
      issues.push('待确认预约映射');
    }
    if (!verified) issues.push(area ? '面积待核定' : drawingArea ? '原图面积待复核' : '缺档案面积');
    const allocation = office ? {RESERVED:'预留', VACANT:'登记空置', ASSIGNED:'已分配', UNREGISTERED:'未登记'}[office.allocation] : '';
    return {
      空间ID: room.uid, 楼栋ID: building.id, 楼层号: floor.floorNo, 楼栋: building.name, 楼层: floor.tag, 房号: room.no, 空间: profile?.label ?? room.label,
      类别: category, 部门: profile?.dept ?? room.dept, 分配状态: allocation, 分配依据: snapshot.allocations?.[room.uid]?.effectiveOn || (office ? '资料推断' : ''),
      资源ID: id || '', 资源名称: resource?.name || '', 资源房号: resource?.roomNumber || '',
      原图平方米: drawingArea, 档案平方米: area ?? null,
      核定平方米: verified ? area : null, 核定人: verified ? latest.by : '', 核定时间: verified ? latest.at : '',
      待核对: issues.join('、')
    };
  })));
  const unbound = resources.filter(r => r.type === 'ROOM' && !bound.has(r.id))
    .map(r => ({资源ID: r.id, 名称: r.name, 位置: r.location, 提示:'未绑定当前三维空间，需核对管理范围'}));
  return {rooms, unbound};
}

export async function inventoryWorkbook(snapshot: Hq3dSnapshot, resources: Resource[]) {
  const {rooms, unbound} = spaceInventory(snapshot, resources);
  const book = new ExcelJS.Workbook();
  function sheet(name: string, rows: Record<string, unknown>[]) {
    const tab = book.addWorksheet(name, {views:[{state:'frozen', ySplit:1, xSplit:1}]});
    if (!rows.length) { tab.addRow(['无记录']); return; }
    tab.columns = Object.keys(rows[0]).map(key => ({header:key, key, width: key.endsWith('ID') || key === '待核对' ? 40 : 20}));
    tab.addRows(rows);
    tab.autoFilter = {from:{row:1,column:1},to:{row:rows.length+1,column:tab.columnCount}};
    tab.getRow(1).font = {bold:true, color:{argb:'FFFFFFFF'}};
    tab.getRow(1).fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FF165A60'}};
  }
  sheet('空间台账', rooms);
  sheet('待核对', rooms.filter(r => r.待核对));
  sheet('未绑定会议室', unbound);
  const pilot = rooms.filter(r => r.待核对);
  if (pilot.length) {
    sheet('现场核查清单', pilot.map((r,i) => ({
      图上编号:i+1, 空间ID:r.空间ID, 房号:r.房号, 空间:r.空间, 部门:r.部门, 资源房号:r.资源房号,
      原图平方米:r.原图平方米, 档案平方米:r.档案平方米, 待核对:r.待核对, 现场房号:'', 现场用途:'',
      核对平方米:'', 依据及图纸版本:'', 核对人:'', 日期:'', 处理意见:''
    })));
    const tab = book.getWorksheet('现场核查清单')!;
    for (let row = 2; row <= pilot.length+1; row++) {
      for (let col = 10; col <= 16; col++) {
        tab.getCell(row,col).fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF4D9'}};
      }
      tab.getCell(row,12).dataValidation = {type:'decimal',operator:'greaterThan',formulae:[0],allowBlank:true,showErrorMessage:true,error:'请填写正数面积'};
    }
  }
  const byRoom=new Map(rooms.map(r=>[r.空间ID,r]));
  const [desks,{assignments,repairs}]=await Promise.all([listDesks(resources),deskOperations()]);
  sheet('工位盘点',desks.map(d=>{
    const room=d.roomUid?byRoom.get(d.roomUid):undefined;
    const owner=assignments.find(a=>a.resourceId===d.resourceId);
    const repair=repairs.find(a=>a.resourceId===d.resourceId);
    return {工位类型:owner?'固定':'共享',固定使用人ID:owner?.userId,分配部门:owner?.department,待整改单号:repair?.id,整改事项:repair?.issue,整改责任人ID:repair?.ownerId,整改截止:repair?.dueAt,工位ID:d.resourceId,工位:d.name,资源位置:d.location,楼栋:room?.楼栋,楼层:room?.楼层,
      房号:room?.房号,空间:room?.空间,使用部门:room?.部门,空间ID:d.roomUid,
      横向比例:d.x,纵向比例:d.y,盘点状态:!d.roomUid?'未定位':d.inspection==='ISSUE'?'存在差异':d.inspection==='MATCH'?'已核对':'待核对',
      说明:d.note,操作人:d.updatedBy,更新时间:d.updatedAt};
  }));
  return book.xlsx.writeBuffer();
}
