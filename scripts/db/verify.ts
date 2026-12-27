import mysql from 'mysql2/promise';
import { dbConfig, REQUIRED_MIGRATION } from '../../server/config.ts';

const connection = await mysql.createConnection(dbConfig());
try {
  const [[clock]]=await connection.query<any[]>('SELECT TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),NOW()) AS offsetSeconds');
  if(Number(clock.offsetSeconds)!==0)throw new Error('MySQL 会话需要使用 UTC，请配置 default-time-zone=+00:00 并重新连接');
  const [migration] = await connection.query<any[]>('SELECT version FROM schema_migrations WHERE version = ?', [REQUIRED_MIGRATION]);
  if (!migration.length) throw new Error(`缺少迁移 ${REQUIRED_MIGRATION}`);
  const [[meta]] = await connection.query<any[]>('SELECT revision FROM office_snapshot_meta WHERE id = 1');
  if (!meta || Number(meta.revision) < 1) throw new Error('快照 revision 未初始化');
  const counts: Record<string, number> = {};
  for (const table of ['office_state', 'bookings', 'notifications', 'notification_read_states', 'user_identities', 'sessions', 'user_preferences', 'audit_events',
    'hq3d_layout_version', 'space_allocation', 'space_desk', 'desk_assignment', 'desk_repair', 'desk_repair_owner']) {
    const [rows] = await connection.query<any[]>(`SELECT COUNT(*) AS count FROM ${table}`);
    counts[table] = Number(rows[0].count);
  }
  await connection.query('SELECT observed_ms FROM room_presence ORDER BY observed_ms DESC LIMIT 1');
  console.log(JSON.stringify({ ok: true, migration: REQUIRED_MIGRATION, revision: Number(meta.revision), counts }, null, 2));
} finally {
  await connection.end();
}
