import { getBookingDisplayStatus } from '../utils/bookingRules.ts';
import { getDbPool, mutateDb, readDb } from './db.ts';
import { DbError } from './errors.ts';
import { containsDesk, rectangle } from '../public/space-geometry.js';
import type { Resource } from '../types.ts';

export type DeskState = {
  resourceId:string;
  roomUid:string|null;
  x:number|null;
  y:number|null;
  inspection:'PENDING'|'MATCH'|'ISSUE';
  note:string;
  revision:number;
  updatedAt?:Date;
  updatedBy?:string;
};
const columns = 'resource_id AS resourceId, room_uid AS roomUid, px AS x, py AS y, inspection, note, revision, updated_at AS updatedAt, updated_by AS updatedBy';
export async function listDesks(resources?:Resource[]) {
  const db=resources ? undefined : await readDb();
  const items = resources ?? db?.resources ?? [];
  const reserved = new Set(db?.bookings?.filter(b=>b.status==='APPROVED' && getBookingDisplayStatus(b)==='IN_PROGRESS').map(b=>b.resourceId));
  const [rows] = await getDbPool().query<any[]>('SELECT '+columns+' FROM space_desk');
  const indexed = new Map<string,DeskState>(rows.map(r=>[r.resourceId,r]));
  return items.filter(r=>r.type==='DESK').map(r=>({
    resourceId:r.id, reserved:reserved.has(r.id), name:r.name, location:r.location, status:r.status,
    revision:0, roomUid:null, x:null, y:null, inspection:'PENDING', note:'', ...indexed.get(r.id)
  }));
}

export async function saveDesk(actorId:string, body:Record<string,unknown>) {
  if (!body || typeof body.resourceId!=='string' || !Number.isSafeInteger(body.revision)) throw new DbError('请刷新工位信息',400);
  return mutateDb(async (db,{connection:conn,audit})=>{
    const resource=db.resources?.find(r=>r.id===body.resourceId && r.type==='DESK');
    if(!resource) throw new DbError('工位不存在',404);
    const [rows]=await conn.query<any[]>('SELECT '+columns+' FROM space_desk WHERE resource_id=? FOR UPDATE',[resource.id]);
    const before:DeskState|undefined=rows[0];
    const revision=before?.revision??0;
    if(revision!==body.revision)throw new DbError('工位已更新，请重新打开盘点窗口',409);
    const note=typeof body.note==='string'?body.note.trim():'';
    if(note.length>512)throw new DbError('说明不能超过 512 字',400);
    if(before?.inspection==='ISSUE' && body.action!=='CHECK')throw new DbError('请先完成整改复核',409);
    if(body.action==='REMOVE'){
      const [fixed]=await conn.query<any[]>('SELECT user_id FROM desk_assignment WHERE resource_id=?',[resource.id]);
      if(fixed.length)throw new DbError('请先释放固定工位',409);
    }
    const next:DeskState={resourceId:resource.id,roomUid:null,x:null,y:null,inspection:'PENDING',note,revision:revision+1};
    if(body.action==='PLACE'){
      const {roomUid,x,y}=body;
      if(typeof roomUid!=='string'||typeof x!=='number'||typeof y!=='number')throw new DbError('请选择工位位置',400);
      // Existing MySQL 8 databases can retain their original collation on the
      // floor and profile tables. Match both keys using the room ledger's collation.
      const [rooms]=await conn.query<any[]>(
        `SELECT r.uid,r.nx,r.nz,r.nw,r.nd,COALESCE(p.category,r.category) AS category, f.geometry_model AS model
         FROM hq3d_room r JOIN hq3d_floor f
           ON f.building_id=r.building_id COLLATE utf8mb4_unicode_ci AND f.floor_no=r.floor_no
         LEFT JOIN hq3d_room_profile p ON p.room_uid=r.uid COLLATE utf8mb4_unicode_ci
         WHERE r.uid=? AND r.is_active=1 FOR UPDATE`,[roomUid]);
      const room=rooms[0];
      if(room?.uid!==roomUid || !['office','open','exec'].includes(room.category))throw new DbError('请在启用的办公空间内定位',400);
      const model=typeof room.model==='string'?JSON.parse(room.model):room.model;
      const points=model?.boundaries?.[roomUid]??rectangle({nx:+room.nx,nz:+room.nz,nw:+room.nw,nd:+room.nd});
      if(!containsDesk(points,x,y))throw new DbError('工位必须位于所选房间内部',400);
      const [same]=await conn.query<any[]>('SELECT resource_id FROM space_desk WHERE room_uid=? AND resource_id<>? AND ABS(px-?)<0.000001 AND ABS(py-?)<0.000001 FOR UPDATE',[roomUid,resource.id,x,y]);
      if(same.length)throw new DbError('该位置已有工位',409);
      Object.assign(next,{roomUid,x,y});
    } else if(body.action==='CHECK'){
      if(!before?.roomUid)throw new DbError('请先定位工位',400);
      if(body.inspection!=='MATCH' && body.inspection!=='ISSUE')throw new DbError('请填写核对结果',400);
      if((body.inspection==='ISSUE'||before.inspection==='ISSUE')&&!note)throw new DbError('请说明差异或整改结果',400);
      Object.assign(next,{roomUid:before.roomUid,x:before.x,y:before.y,inspection:body.inspection});
    } else if(body.action!=='REMOVE'||!before?.roomUid||!note)throw new DbError('解除定位需要填写原因',400);
    await conn.query(`INSERT INTO space_desk(resource_id,room_uid,px,py,inspection,note,revision,updated_by)
      VALUES(?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE room_uid=VALUES(room_uid),px=VALUES(px),py=VALUES(py),
      inspection=VALUES(inspection),note=VALUES(note),revision=VALUES(revision),updated_by=VALUES(updated_by)`,
      [resource.id,next.roomUid,next.x,next.y,next.inspection,note,next.revision,actorId]);
    if(next.inspection==='ISSUE' && before?.inspection!=='ISSUE'){
      await conn.query('INSERT INTO desk_repair(resource_id,issue,opened_by) VALUES (?,?,?)',[resource.id,note,actorId]);
    }else if(next.inspection==='MATCH'&&before?.inspection==='ISSUE'){
      await conn.query('UPDATE desk_repair SET resolution=?,closed_by=?,closed_at=CURRENT_TIMESTAMP(3) WHERE resource_id=? AND closed_at IS NULL',[note,actorId,resource.id]);
    }
    await audit({actorId,action:'SPACE_DESK_'+body.action,entityType:'SPACE_DESK',entityId:resource.id,details:{before:before??null,after:next}});
    const [saved]=await conn.query<any[]>('SELECT '+columns+' FROM space_desk WHERE resource_id=?',[resource.id]);
    return saved[0] as DeskState;
  },{snapshot:false});
}

export async function deskHistory(id:string) {
  const [rows]=await getDbPool().query<any[]>(
    `SELECT actor_id AS actor, action, created_at AS createdAt, details
       FROM audit_events WHERE entity_type='SPACE_DESK' AND entity_id=?
       ORDER BY created_at DESC, id DESC LIMIT 50`,[id]);
  return rows.map(({details,...row})=>({...row,after:(typeof details==='string'?JSON.parse(details):details).after}));
}

export async function deskLabel(id:string,origin:string|undefined) {
  if(!origin || !/^https?:\/\//.test(origin))throw new DbError('请从应用页面生成二维码',400);
  if(!(await listDesks()).some(d=>d.resourceId===id))throw new DbError('工位不存在',404);
  const link=new URL('/hq3d.html',origin);
  link.hash=new URLSearchParams({desk:id}).toString();
  const qr=(await import('qrcode')).default;
  return {link:link.href,image:await qr.toDataURL(link.href,{width:400,margin:4,errorCorrectionLevel:'M'})};
}
