import type { PoolConnection } from 'mysql2/promise';
import type { Booking, Resource } from '../types.ts';
import type { OfficeDb } from './tools.ts';
import type { Hq3dSeedData } from './hq3dLayout.ts';
import { officeToday } from './spaceAllocation.ts';
import { DEFAULT_WORKFLOW } from '../constants.ts';

import { campus } from '../utils/campus.ts';

// Only populate estimates for the synthetic campus. Do not mark room areas as verified.
export async function setDemoFloorAreas(conn: PoolConnection) {
  for (const [key, building] of Object.entries(campus.buildings)) {
    await conn.execute('UPDATE hq3d_floor SET area_total = ? WHERE building_id = ? AND area_total IS NULL',
      [building.floorArea, key.toLowerCase()]);
  }
}

const minute=60000;
const day=1440*minute;
const iso=(time:number)=>new Date(time).toISOString();
const extraUsers=[
  ['小禾','行政部','SERVICE_COORDINATOR'],
  ['小舟','行政部','FRONT_DESK'],
  ['小松','运维组','SECURITY_ADMIN'],
  ['小溪','信息技术部','AUDITOR'],
  ['小帆','销售部','EMPLOYEE'],
  ['小北','架构组','EMPLOYEE']
];

export function addDemoActivity(db:OfficeDb, now=Date.now()){
  const users=db.users!;
  for(const [index,[name,department,role]] of extraUsers.entries()){
    const id=String(index+4);
    users.push({id,name,department,role:[role],email:'member'+id+'@example.invalid',
      mobile:'1000000000'+id,landline:'000-0000000'+id});
  }
  const rooms=db.resources!.filter(r=>r.type==='ROOM' && r.status==='AVAILABLE' && !r.isExclusive);
  if(rooms.length<4)throw Error('演示场景至少需要四间可用的公共会议室');
  const startOfToday=Date.parse(officeToday()+'T00:00:00+08:00');
  const themes=['产品周会','新版原型评审','客户体验回访','春季发布计划','设计共创会','工程复盘'];
  const book=(resource:Resource,start:number,status:Booking['status'],purpose:string,userId='3')=>{
    const id='sample-'+(db.bookings!.length+1);
    const requester=users.find(u=>u.id===userId)!;
    const accepted=['APPROVED','COMPLETED'].includes(status);
    const item:Booking={
      id,userId,resourceId:resource.id,type:resource.type,status,purpose,participants:4,
      createdAt:iso(start-day),startTime:iso(start),endTime:iso(start+60*minute),
      currentNodeIndex:accepted?DEFAULT_WORKFLOW.length:0,approvalWorkflow:DEFAULT_WORKFLOW,workflowVersion:1,
      contactSnapshot:{userId,name:requester.name,landline:requester.landline!,mobile:requester.mobile!},
      approvalHistory:accepted?DEFAULT_WORKFLOW.map((node,i)=>({
        nodeName:node.name,approverName:users[1-i].name,approverId:users[1-i].id,
        status:'APPROVED',timestamp:iso(start-(20-i)*60*minute)
      })):[]
    };
    if(status==='COMPLETED'){
      item.checkedInAt=iso(start+3*minute);
      item.actualEndTime=iso(start+54*minute);
      db.usageFacts!.push({bookingId:id,scheduleVersion:1,source:'CHECK_IN',revision:1,scheduledMinutes:60,
        scheduledStartTime:item.startTime,scheduledEndTime:item.endTime,actualStartTime:item.checkedInAt,
        actualEndTime:item.actualEndTime,actualMinutes:51});
    }
    db.bookings!.push(item);
    return item;
  };
  // Keep the timeline useful on any install date. The second month has a higher load.
  for(let days=60;days>0;days--){
    for(let slot=0;slot<(days>30?3:6);slot++){
      const room=rooms[(days*3+slot*7)%rooms.length];
      const start=startOfToday-days*day+(9+slot)*60*minute;
      book(room,start,days%11===0 && slot===0?'CANCELLED':'COMPLETED',themes[(slot+days)%themes.length],['3','8','9'][slot%3]);
    }
  }
  const current=book(rooms[0],now-12*minute,'APPROVED','跨团队演示会');
  current.checkedInAt=iso(now-10*minute);
  const next=book(rooms[1],now+90*minute,'APPROVED','新成员交流会','8');
  next.isVideoConference=true;
  db.workOrders!.push({id:'sample-video',bookingId:next.id,type:'VIDEO',title:'新成员交流会 · 远程连线测试',
    status:'TODO',areaId:'area-default',assigneeRole:'SERVICE_COORDINATOR',createdAt:next.createdAt});
  book(rooms[2],startOfToday+day+14*60*minute,'PENDING','联合工作坊');
  book(rooms[3],startOfToday+2*day+10*60*minute,'APPROVED','季度目标讨论','9');
  db.notifications!.push({id:'sample-notice',userId:'3',title:'工作坊申请已提交',
    content:'可在我的申请中查看审核进度。',timestamp:iso(now),isRead:false,type:'INFO'});
}

// Match the two ledgers by stable keys, never by the order of room labels.
export async function linkCampus(conn:PoolConnection,data:Hq3dSeedData,resources:Resource[],demo:boolean){
  const roomByKey=new Map(resources.filter(r=>r.type==='ROOM').map(r=>[r.building?.toLowerCase()+'-'+r.floor+'-'+r.roomNumber,r]));
  const links:unknown[][]=[];
  const allocations:unknown[][]=[];
  for(const building of data.buildings){
    for(const [index,floor] of building.floors.entries()){
      for(const room of floor.rooms){
        const resource=roomByKey.get(building.id+'-'+(index+1)+'-'+room.no);
        if(room.cat==='meeting' && resource)links.push([room.uid,resource.id,'sample','import','EXPLICIT','初始关联','system',new Date(),'system',new Date()]);
        if(demo && ['open','office'].includes(room.cat)){
          const state=room.dept?'ASSIGNED':room.label.includes('预留')?'RESERVED':'VACANT';
          allocations.push([room.uid,officeToday(),state,room.dept||'','','演示初始分配','1']);
        }
      }
    }
  }
  if(links.length!==resources.filter(r=>r.type==='ROOM').length)throw Error('会议室与楼层数据不一致，请重新生成或核对输入');
  if(links.length)await conn.query(`INSERT INTO hq3d_room_resource
    (room_uid,resource_id,plan_id,decision_ref,decision_basis,note,created_by,created_at,updated_by,updated_at) VALUES ?`,[links]);
  if(!demo)return;
  await setDemoFloorAreas(conn);
  if(allocations.length)await conn.query(`INSERT INTO space_allocation
    (room_uid,effective_on,allocation,department,person,reason,actor_id) VALUES ?`,[allocations]);
}

export async function addDemoDesks(conn:PoolConnection,db:OfficeDb,data:Hq3dSeedData){
  const owners=db.users!.filter(u=>['3','8','9'].includes(u.id));
  const points:unknown[][]=[];
  for(const building of data.buildings){
    for(const [index,floor] of building.floors.slice(0,3).entries()){
      const room=floor.rooms.find(r=>r.cat==='open')!;
      for(let i=0;i<4;i++){
        const serial=String(points.length+1).padStart(2,'0');
        const resourceId='desk-'+serial;
        const issue=serial==='08';
        db.resources!.push({id:resourceId,code:'DESK-'+serial,type:'DESK',name:'工位 '+serial,
          location:building.name+' '+(index+1)+'层 · '+room.no,features:['双显示器'],isPublic:true,
          status:issue?'MAINTENANCE':'AVAILABLE'});
        const note=issue?'显示器支架松动':'现场核对一致';
        points.push([resourceId,room.uid,room.nx+room.nw*(i%2?.72:.28),room.nz+room.nd*(i<2?.3:.7),
          issue?'ISSUE':'MATCH',note,1,'1']);
        if(issue)await conn.query('INSERT INTO desk_repair(resource_id,issue,opened_by) VALUES(?,?,?)',[resourceId,note,'1']);
        const owner=owners[points.length-1];
        if(owner)await conn.query('INSERT INTO desk_assignment(resource_id,user_id,department,batch_id) VALUES(?,?,?,?)',
          [resourceId,owner.id,owner.department,'sample']);
      }
    }
  }
  await conn.query('INSERT INTO space_desk(resource_id,room_uid,px,py,inspection,note,revision,updated_by) VALUES ?',[points]);
}
