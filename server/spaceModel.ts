import { bounds, validatePolygon } from '../public/space-geometry.js';
import type { Hq3dSeedRoom } from './hq3dLayout.ts';
import { DbError } from './errors.ts';

export type FloorModel = {
  width: number;
  depth: number;
  source: string;
  boundaries: Record<string, number[][]>;
};
export function parseFloorModel(input: unknown, rooms: Hq3dSeedRoom[]): FloorModel | undefined {
  if (input == null) return undefined;
  const {width,depth,source,boundaries} = input as FloorModel;
  const invalid = (detail: string) => new DbError('INVALID_HQ3D_LAYOUT',400,{detail});
  if (![width,depth].every(n=>Number.isFinite(n) && n>0 && n<=10000) ||
      typeof source !== 'string' || !source.trim() || source.length>200 ||
      !boundaries || typeof boundaries !== 'object' || Array.isArray(boundaries)) {
    throw invalid('请提供有效的楼层宽度、进深、校准依据和房间边界');
  }
  const byUid = new Map(rooms.map(room=>[room.uid,room]));
  for (const [uid,points] of Object.entries(boundaries)) {
    const room = byUid.get(uid);
    if (!room) throw invalid('存在未关联房间的边界，请核对 ' + uid);
    try { validatePolygon(points); }
    catch (error) { throw invalid(room.label + ' · ' + (error as Error).message); }
    const box = bounds(points);
    for (const key of ['nx','nz','nw','nd'] as const) {
      if (Math.abs(box[key]-room[key])>0.000001) throw invalid(room.label+' 的边界与包围框不一致，请重新编辑');
    }
  }
  return {width,depth,source:source.trim(),boundaries:Object.fromEntries(Object.entries(boundaries).sort(([a],[b])=>a.localeCompare(b)))};
}
