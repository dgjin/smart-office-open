// Normalized coordinates, origin at the plan's upper left, positive y south.
export function rectangle(r) {
  const {nx:x,nz:y,nw:w,nd:h} = r;
  const right = Math.min(1,x+w), bottom = Math.min(1,y+h);
  return [[x,y],[right,y],[right,bottom],[x,bottom]];
}
export function polygonArea(points) {
  return Math.abs(points.reduce((sum,[x,y],i) => {
    const [u,v] = points[(i+1)%points.length];
    return sum+x*v-y*u;
  },0))/2;
}
const turn = ([x,y],[u,v],[a,b]) => (u-x)*(b-y)-(v-y)*(a-x);
function intersects(a,b,c,d) {
  for (const i of [0,1]) {
    if (Math.max(a[i],b[i]) < Math.min(c[i],d[i]) || Math.max(c[i],d[i]) < Math.min(a[i],b[i])) return false;
  }
  return turn(a,b,c)*turn(a,b,d)<=0 && turn(c,d,a)*turn(c,d,b)<=0;
}
export function validatePolygon(points) {
  if (!Array.isArray(points) || points.length<3 || points.length>96) throw Error('边界需有 3 至 96 个顶点');
  if (points.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>1))) throw Error('顶点超出楼层范围');
  const n=points.length;
  for(let i=0;i<n;i++) {
    const a=points[i], b=points[(i+1)%n], c=points[(i+2)%n];
    if(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-6) throw Error('存在重复或过近的顶点');
    if(Math.abs(turn(a,b,c))<1e-12 && (a[0]-b[0])*(c[0]-b[0])+(a[1]-b[1])*(c[1]-b[1])>0) throw Error('边界发生折返');
    for(let j=i+2;j<n;j++) {
      if(i===0&&j===n-1) continue;
      if(intersects(a,b,points[j],points[(j+1)%n])) throw Error('空间边界不能自交');
    }
  }
  if(polygonArea(points)<1e-8) throw Error('空间面积过小');
}
export function bounds(points) {
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const nx=Math.min(...xs), nz=Math.min(...ys);
  return {nx,nz,nw:Math.max(...xs)-nx,nd:Math.max(...ys)-nz};
}

// A workstation must be strictly inside its room. Shared walls belong to neither side.
export function containsDesk(points,x,y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  let inside=false;
  for(let i=0;i<points.length;i++) {
    const a=points[i],b=points[(i+1)%points.length];
    const [ax,ay]=a,[bx,by]=b;
    if(Math.abs(turn(a,b,[x,y]))<1e-10 && (x-ax)*(x-bx)<=0 && (y-ay)*(y-by)<=0)return false;
    if((ay>y)!==(by>y) && x < ax+(y-ay)*(bx-ax)/(by-ay)) inside=!inside;
  }
  return inside;
}
