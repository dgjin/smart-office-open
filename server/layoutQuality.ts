import type { Hq3dLayoutFloor, Hq3dLayoutIssue } from './hq3dLayoutImport.ts';

// Legacy drawings can contain nested annotations. Report overlaps for review.
export function layoutWarnings(floors: Hq3dLayoutFloor[]): Hq3dLayoutIssue[] {
  const warnings: Hq3dLayoutIssue[] = [];
  const epsilon = 0.000001;
  for (const floor of floors) {
    const rooms = [...floor.rooms].sort((a, b) => a.nx - b.nx);
    const numbers = new Set<string>();
    for (let i = 0; i < rooms.length; i++) {
      const a = rooms[i];
      const no = a.no?.trim().toLowerCase();
      if (no && numbers.has(no)) warnings.push({
        uid: a.uid, code: 'DUPLICATE_NUMBER', message: floor.tag + ' 房号重复，请核对 ' + a.no
      });
      if (no) numbers.add(no);
      for (let j = i + 1; j < rooms.length && warnings.length < 30; j++) {
        const b = rooms[j];
        if (b.nx >= a.nx + a.nw - epsilon) break;
        if (Math.min(a.nz + a.nd, b.nz + b.nd) - Math.max(a.nz, b.nz) <= epsilon) continue;
        warnings.push({ uid: a.uid, code: 'OVERLAP',
          message: floor.tag + ' 边界重叠，请核对 ' + (a.no || a.label) + ' 与 ' + (b.no || b.label) });
      }
      if (warnings.length >= 30) {
        warnings.push({code: 'LIMIT', message: '仅显示前 30 条，请修正后重新预检。'});
        return warnings;
      }
    }
  }
  return warnings;
}
