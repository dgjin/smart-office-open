// Stable keys link the booking ledger to the spatial model.
// Change display names, floor counts and aspect ratios before generating the sample.
export const campus = {
  name: '星桥工作室',
  buildings: {
    MAIN: { name: '云帆楼', floors: 16, aspect: 1.65, floorArea: 1080 },
    ANNEX: { name: '澄湖楼', floors: 6, aspect: 1.3, floorArea: 810 }
  }
} as const;
