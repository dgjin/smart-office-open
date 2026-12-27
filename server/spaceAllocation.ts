import { readDb, getDbPool } from './db.ts';
import { DbError } from './errors.ts';
import { writeAudit } from './audit.ts';

export type Allocation = {
  effectiveOn: string;
  allocation: 'ASSIGNED' | 'RESERVED' | 'VACANT';
  department: string;
  person: string;
};
export const officeToday = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const dateKey = (value: unknown) => {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    throw new DbError('无效的分配日期', 400);
  return value;
};

export function allocationInput(body: Record<string, unknown>) {
  if (!body || typeof body !== 'object') throw new DbError('无效的分配记录', 400);
  const field = (key: string, max = 255) => {
    const value = body[key] ?? '';
    if (typeof value !== 'string' || value.trim().length > max) throw new DbError('分配字段格式或长度错误', 400);
    return value.trim();
  };
  const allocation = field('allocation');
  const departmentId = field('departmentId',128);
  const personId = field('personId',128);
  const department = field('department');
  const person = field('person');
  const reason = field('reason', 512);
  const revision = field('revision', 20);
  if (!/^\d+$/.test(revision) || !reason || !['ASSIGNED','RESERVED','VACANT'].includes(allocation))
    throw new DbError('请核对版本、分配状态及调整原因', 400);
  if (allocation === 'ASSIGNED' && !department && !person && !departmentId && !personId) throw new DbError('请填写部门或使用人', 400);
  if (allocation !== 'ASSIGNED' && (department || person || departmentId || personId)) throw new DbError('预留或空置时请清空部门及使用人', 400);
  return { departmentId, personId, allocation, department, person, reason, revision, effectiveOn: dateKey(body.effectiveOn) };
}

const columns = "DATE_FORMAT(effective_on,'%Y-%m-%d') AS effectiveOn, allocation, department, person";
export async function currentAllocations() {
  const [rows] = await getDbPool().query<any[]>(
    `SELECT room_uid, ${columns} FROM (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY room_uid ORDER BY effective_on DESC, id DESC) AS pos
       FROM space_allocation WHERE effective_on <= ? AND EXISTS (
         SELECT 1 FROM hq3d_room r WHERE r.uid = space_allocation.room_uid AND r.is_active = 1
       )
     ) ranked WHERE pos = 1`, [officeToday()]);
  return Object.fromEntries(rows.map(({room_uid,...value}) => [room_uid,value])) as Record<string, Allocation>;
}

export async function allocationHistory(uid: string, date: string | null) {
  const today = officeToday();
  const asOf = dateKey(date ?? today);
  const [history] = await getDbPool().query<any[]>(
    `SELECT CAST(id AS CHAR) AS revision, ${columns}, department_id AS departmentId, person_id AS personId, reason, actor_id AS actorId, created_at AS createdAt
     FROM space_allocation WHERE room_uid = ? ORDER BY space_allocation.id DESC`, [uid]);
  const current = history.reduce((best, row) => row.effectiveOn <= asOf &&
    (!best || row.effectiveOn > best.effectiveOn) ? row : best, null);
  return { today, asOf, current, revision: history[0]?.revision ?? '0', history };
}

export async function allocationDirectory() {
  const db = await readDb();
  return {
    departments:(db.departments || []).map(({id,name})=>({id,name})),
    people:(db.users || []).filter(user=>user.status !== 'DISABLED').map(({id,name,department})=>({id,name,department}))
  };
}

export async function allocateSpace(uid: string, actorId: string, body: Record<string, unknown>) {
  const data = allocationInput(body);
  if (data.departmentId || data.personId) {
    const directory = await allocationDirectory();
    const dept = directory.departments.find(d=>d.id===data.departmentId);
    const user = directory.people.find(u=>u.id===data.personId);
    if ((data.departmentId && !dept) || (data.personId && !user)) throw new DbError('部门或人员已失效，请刷新目录',409);
    if (dept && user && dept.name !== user.department) throw new DbError('人员与所选部门不一致',400);
    data.department = dept?.name ?? user?.department ?? '';
    data.person = user?.name ?? '';
    const matches = directory.departments.filter(d=>d.name===data.department);
    if (!dept && matches.length === 1) data.departmentId = matches[0].id;
  }
  const conn = await getDbPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rooms] = await conn.query<any[]>('SELECT uid, category FROM hq3d_room WHERE uid = ? AND is_active = 1 FOR UPDATE', [uid]);
    if (rooms[0]?.uid !== uid) throw new DbError('空间不存在或已停用', 404);
    const [profiles] = await conn.query<any[]>('SELECT category FROM hq3d_room_profile WHERE room_uid = ? FOR UPDATE', [uid]);
    if (!['office','exec','open'].includes(profiles[0]?.category ?? rooms[0].category))
      throw new DbError('仅办公空间可调拨', 400);
    const [rows] = await conn.query<any[]>('SELECT CAST(id AS CHAR) AS revision FROM space_allocation WHERE room_uid = ? ORDER BY id DESC LIMIT 1 FOR UPDATE', [uid]);
    if ((rows[0]?.revision ?? '0') !== data.revision) throw new DbError('分配记录已更新，请刷新后重试', 409);
    const [result] = await conn.query<any>(
      'INSERT INTO space_allocation (room_uid,effective_on,allocation,department,person,reason,actor_id,department_id,person_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [uid,data.effectiveOn,data.allocation,data.department,data.person,data.reason,actorId,data.departmentId || null,data.personId || null]);
    await writeAudit(conn, {actorId, action:'SPACE_ALLOCATION', entityType:'SPACE_ALLOCATION',
      entityId:String(result.insertId), details:{uid,effectiveOn:data.effectiveOn,allocation:data.allocation}});
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }
}
