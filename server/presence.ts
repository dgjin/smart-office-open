import type {IncomingMessage} from 'node:http';
import type {DoorDevice, MeetingRoomMonitoringItem} from '../types.ts';
import {authenticate} from './devices.ts';
import {getDbPool} from './db.ts';
import {DbError} from './errors.ts';
import {publishMonitoringChange} from './monitoringEvents.ts';

const ttl=300000;
const day=86400000;

export async function recordPresence(req:IncomingMessage,input:any){
  const {device}=await authenticate(req);
  const now=Date.now();
  const observed=input?.observedAt;
  if(typeof input?.occupied!=='boolean'||!Number.isSafeInteger(observed)||observed>now||observed<=now-ttl)
    throw new DbError('INVALID_PRESENCE_SAMPLE',400);
  // Identity and room always come from the authenticated binding.
  const [result]=await getDbPool().query<any>(
    'INSERT IGNORE INTO room_presence(device_id,resource_id,observed_ms,occupied) VALUES(?,?,?,?)',
    [device.id,device.resourceId,observed,input.occupied]);
  if(result.affectedRows)publishMonitoringChange('workspace');
  return {accepted:!!result.affectedRows};
}

export async function addPresence(rooms:MeetingRoomMonitoringItem[],devices:DoorDevice[],now=Date.now()){
  const active=new Map(devices.filter(d=>d.status==='ACTIVE').map(d=>[d.resourceId,d.id]));
  if(!active.size)return rooms;
  const start=now-day;
  const [rows]=await getDbPool().query<any[]>(`
    WITH samples AS (
      SELECT device_id,resource_id,observed_ms,occupied,
        LEAD(observed_ms) OVER (PARTITION BY device_id ORDER BY observed_ms) AS following
      FROM room_presence WHERE observed_ms BETWEEN ? AND ?
    ), periods AS (
      SELECT *, GREATEST(0,LEAST(COALESCE(following,?),observed_ms+?)-GREATEST(observed_ms,?)) AS duration
      FROM samples
    )
    SELECT resource_id,device_id,MAX(observed_ms) AS latest,
      MAX(IF(following IS NULL,occupied,NULL)) AS occupied,
      SUM(duration) AS covered,SUM(duration*occupied) AS used
    FROM periods GROUP BY resource_id,device_id`,[start-ttl,now,now,ttl,start]);
  const byRoom=new Map(rows.filter(r=>active.get(r.resource_id)===r.device_id).map(r=>[r.resource_id,r]));
  for(const room of rooms){
    const row=byRoom.get(room.resourceId);
    if(!row)continue;
    room.presenceAt=new Date(Number(row.latest)).toISOString();
    if(now-row.latest<ttl)room.presence=row.occupied?'PRESENT':'EMPTY';
    room.coveragePercent=Math.round(row.covered/day*1000)/10;
    room.occupiedMinutes=Math.round(row.used/60000);
    room.idleMinutes=Math.round(row.covered/60000)-room.occupiedMinutes;
  }
  return rooms;
}
