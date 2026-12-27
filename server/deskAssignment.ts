import {randomUUID} from 'node:crypto';
import {getDbPool,mutateDb} from './db.ts';
import {DbError} from './errors.ts';

export async function deskOperations(){
  const [assignments]=await getDbPool().query<any[]>('SELECT resource_id AS resourceId,user_id AS userId,department,batch_id AS batchId FROM desk_assignment');
  const [repairs]=await getDbPool().query<any[]>(`SELECT r.id,resource_id AS resourceId,issue,opened_at AS openedAt,
    o.user_id AS ownerId,o.due_at AS dueAt FROM desk_repair r LEFT JOIN desk_repair_owner o ON o.repair_id=r.id
    WHERE closed_at IS NULL ORDER BY o.due_at IS NULL,o.due_at,r.id`);
  const [[stats]]=await getDbPool().query<any[]>('SELECT COUNT(closed_at) AS resolved FROM desk_repair');
  return {assignments,repairs,resolved:Number(stats.resolved)};
}

// A move explicitly lists both the vacated desks and their destinations.
export async function assignDesks(actorId:string,input:any){
  const items=input?.items;
  const note=typeof input?.note==='string'?input.note.trim():'';
  if(!Array.isArray(items)||!items.length||items.length>200||!note||note.length>512||
    items.some(i=>!i||typeof i.resourceId!=='string'||typeof i.userId!=='string'||!Number.isSafeInteger(i.revision))||
    new Set(items.map(i=>i.resourceId)).size!==items.length)throw new DbError('请核对工位、版本和调整原因',400);
  const owners=items.filter(i=>i.userId).map(i=>i.userId);
  if(new Set(owners).size!==owners.length)throw new DbError('同一人员不能重复分配固定工位',409);
  return mutateDb(async(db,{connection:conn,audit})=>{
    const batchId=randomUUID();
    const [assigned]=await conn.query<any[]>('SELECT resource_id,user_id FROM desk_assignment FOR UPDATE');
    const changes=[];
    for(const item of items){
      const resource=db.resources?.find(r=>r.id===item.resourceId && r.type==='DESK');
      if(!resource)throw new DbError('工位不存在',404);
      const [rows]=await conn.query<any[]>('SELECT revision,room_uid,inspection FROM space_desk WHERE resource_id=? FOR UPDATE',[resource.id]);
      const state=rows[0];
      if(!state?.room_uid || state.revision!==item.revision)throw new DbError('工位未定位或版本已变化，请刷新',409);
      const previous=assigned.find(r=>r.resource_id===resource.id)?.user_id||'';
      const user=db.users?.find(u=>u.id===item.userId&&u.status!=='DISABLED');
      if(item.userId){
        if(!user || (input.department && user.department!==input.department))throw new DbError('人员不可用或部门不匹配',400);
        if(state.inspection==='ISSUE'||['MAINTENANCE','PENDING'].includes(resource.status))throw new DbError('目标工位需要先完成整改或开放',409);
        if(assigned.some(r=>r.user_id===user.id&&!items.some(i=>i.resourceId===r.resource_id)))throw new DbError('该员工已有固定工位，请一并释放原工位',409);
        if(db.bookings?.some(b=>b.resourceId===resource.id && b.userId!==user.id && ['PENDING','APPROVED'].includes(b.status) && Date.parse(b.actualEndTime||b.endTime)>Date.now()))throw new DbError('工位存在他人有效预约，请先处理',409);
      }
      changes.push({resourceId:resource.id,userId:item.userId,department:user?.department||'',previous});
    }
    for(const c of changes)await conn.query('DELETE FROM desk_assignment WHERE resource_id=?',[c.resourceId]);
    for(const c of changes){
      if(c.userId)await conn.query('INSERT INTO desk_assignment(resource_id,user_id,department,batch_id) VALUES (?,?,?,?)',[c.resourceId,c.userId,c.department,batchId]);
      await conn.query('UPDATE space_desk SET revision=revision+1,updated_by=? WHERE resource_id=?',[actorId,c.resourceId]);
      await audit({actorId,action:'DESK_ASSIGNMENT',entityType:'SPACE_DESK',entityId:c.resourceId,details:{batchId,note,after:{...c,note}}});
    }
    return {batchId,count:changes.length};
  });
}

export async function assignRepair(actorId:string,input:any){
  const due = new Date(typeof input?.dueAt==='string' ? input.dueAt : '');
  if(!Number.isSafeInteger(input?.id) || typeof input.userId!=='string' ||
    !Number.isSafeInteger(input.revision) || !(due.getTime()>Date.now()) || due.getUTCFullYear()>2037)
    throw new DbError('请选择责任人并设置有效的未来截止时间',400);
  return mutateDb(async(db,{connection,scheduleJob,audit})=>{
    const owner=db.users?.find(u=>u.id===input.userId && u.status!=='DISABLED');
    if(!owner)throw new DbError('责任人不可用',400);
    const [rows]=await connection.query<any[]>(`SELECT r.resource_id,r.issue,d.revision
      FROM desk_repair r JOIN space_desk d ON d.resource_id=r.resource_id
      WHERE r.id=? AND r.closed_at IS NULL AND d.inspection='ISSUE' FOR UPDATE`,[input.id]);
    const row=rows[0];
    if(!row || row.revision!==input.revision)throw new DbError('工单状态已变化，请刷新',409);
    const desk=db.resources?.find(r=>r.id===row.resource_id);
    if(!desk)throw new DbError('工位不存在',404);
    await connection.query(`INSERT INTO desk_repair_owner(repair_id,user_id,due_at,assigned_by)
      VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),due_at=VALUES(due_at),
      assigned_by=VALUES(assigned_by),assigned_at=CURRENT_TIMESTAMP(3)`,[input.id,owner.id,due,actorId]);
    await connection.query('UPDATE space_desk SET revision=revision+1,updated_by=? WHERE resource_id=?',[actorId,desk.id]);
    const id='repair-assigned-'+randomUUID();
    (db.notifications??=[]).unshift({id,userId:owner.id,title:'工位整改 #'+input.id,
      content:desk.name+' · '+row.issue+' · 截止 '+due.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）',
      type:'WARNING',timestamp:new Date().toISOString(),isRead:false});
    await scheduleJob({key:'repair:'+id,type:'DESK_REPAIR_DUE',runAt:due,
      payload:{repairId:input.id,ownerId:owner.id,dueAt:due.toISOString()}});
    await audit({actorId,action:'DESK_REPAIR_ASSIGN',entityType:'SPACE_DESK',entityId:desk.id,
      details:{after:{userId:owner.id,repairId:input.id,note:due.toISOString()}}});
    return {id:input.id};
  });
}
