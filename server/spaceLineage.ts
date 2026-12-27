import { DbError } from './errors.ts';
import type { Hq3dLayoutReport, Hq3dLayoutIssue } from './hq3dLayoutImport.ts';

export type SpaceChange = { from: string[]; to: string[] };

export function parseLineage(value: unknown): SpaceChange[] {
  if (value === undefined) return [];
  const invalid = () => new DbError('INVALID_HQ3D_LAYOUT', 400, {detail:'拆合关系只允许一拆多或多合一，每个空间只能参与一次，请核对 UID。'});
  if (!Array.isArray(value)) throw invalid();
  const used = new Set<string>();
  const ids = (items: unknown): string[] => {
    if (!Array.isArray(items) || !items.length) throw invalid();
    return items.map(uid => {
      if (typeof uid !== 'string' || !uid || uid.trim() !== uid || uid.length > 255 || used.has(uid.toLowerCase())) throw invalid();
      used.add(uid.toLowerCase());
      return uid;
    });
  };
  return value.map(item => {
    const from = ids(item?.from), to = ids(item?.to);
    if ((from.length === 1) === (to.length === 1)) throw invalid();
    return {from,to};
  });
}

export function checkLineage(links: SpaceChange[], changes: Hq3dLayoutReport['changes']): Hq3dLayoutIssue[] {
  const byId = new Map(changes.map(change => [change.uid, change]));
  const errors: Hq3dLayoutIssue[] = [];
  for (const {from,to} of links) {
    const floor = byId.get(from[0])?.floorNo;
    if (from.some(uid => byId.get(uid)?.action !== 'RETIRE' || byId.get(uid)?.floorNo !== floor) ||
        to.some(uid => byId.get(uid)?.action !== 'CREATE' || byId.get(uid)?.floorNo !== floor)) {
      errors.push({code:'INVALID_SPACE_LINEAGE',uid:from[0],
        message:'拆合必须在同一楼层完成，原空间须可停用，目标须使用全新 UID。请核对 ' + from[0]});
    }
  }
  return errors;
}
