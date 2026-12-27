import { mkdirSync, writeFileSync } from 'node:fs';
import { campus } from '../../utils/campus.ts';
import { validateHq3dLayout, type Hq3dSeedBuilding, type Hq3dSeedRoom } from '../../server/hq3dLayout.ts';
import type { Resource } from '../../types.ts';
import { getRoomCategory } from '../../utils/resourceDomain.ts';

const pad = (v:number) => String(v).padStart(2, '0');
const rooms: Resource[] = [];
const buildings: Hq3dSeedBuilding[] = [];
const labels = ['晨曦','微风','白露','山岚','流萤','长夏','云海','晚星','秋水','初雪','春溪','新月'];
const departments = ['架构组','运维组','行政部','市场部','销售部'];
for (const key of Object.keys(campus.buildings) as (keyof typeof campus.buildings)[]) {
  const { name, floors, aspect } = campus.buildings[key];
  if (!name.trim() || !Number.isFinite(aspect) || !Number.isInteger(floors) || floors < 1 || floors > 99 || aspect <= 0) throw Error('请检查楼栋参数');
  const id = key.toLowerCase();
  const building:Hq3dSeedBuilding = { id,name,aspect,aspAll:Array(floors).fill(aspect),floors:[] };
  buildings.push(building);
  for (let floor=1; floor<=floors; floor++){
    const spaces:Hq3dSeedRoom[] = [];
    building.floors.push({ sheet:name+floor+'层', rooms:spaces });
    // Three bands separated by circulation lanes. Stagger the column widths.
    const edges = (floor + buildings.length)%2 ? [0,.31,.55,.79,1] : [0,.24,.52,.72,1];
    for(let i=0;i<12;i++){
      const no=String(floor)+pad(i+1);
      const uid='demo-'+id+'-'+pad(floor)+'-'+pad(i+1);
      const row=Math.floor(i/4), col=i%4;
      const nx=edges[col]+.01, nz=[.02,.38,.71][row];
      const nw=Number((edges[col+1]-edges[col]-.02).toFixed(2)), nd=[.28,.25,.27][row];
      const dept=departments[(floor+buildings.length+i)%departments.length];
      const room:Hq3dSeedRoom={uid,no,cat:'office',label:dept+'工作间',nx,nz,nw,nd,frac:nw*nd};
      if(i<2){
        const hall=key==='MAIN' && floor===2 && i===0;
        const capacity=hall?64:[6,10,16,24][(floor+i*2)%4];
        const label=hall?'礼堂':labels[(floor*2+i)%labels.length]+'会议室';
        room.cat='meeting';room.label=label;
        const last=floor===floors;
        const exclusive=last && !i && !hall;
        rooms.push({
          id:'room-'+id+'-'+no, code:key+'-'+no, name:name+' '+no+' · '+label, type:'ROOM',
          campus:campus.name,building:key,floor,roomNumber:no,capacity,roomCategory:getRoomCategory(capacity,hall),
          location:name+' '+floor+'层 · '+no,openStart:'08:00',openEnd:'21:00',
          features: i ? ['白板','投屏显示器'] : ['视频会议系统','投屏显示器','多孔插座'],
          status: last && i ? 'PENDING' : (floor===3 && i && key==='ANNEX' ? 'MAINTENANCE':'AVAILABLE'),
          isPublic:!exclusive,isExclusive:exclusive,exclusiveLeaderLevel:exclusive?'项目负责人':undefined
        });
      }else if(i<8){
        room.cat=i===2?'open':'office';
        room.label=i===2?'协作区':i===6?'预留工作间':i===7?'空置工作间':dept+'工作间';
        if(i<6)room.dept=dept;
      }else{
        room.cat=[floor===1?'front':'welfare','lift','wc','stair'][i-8];
        room.label=[floor===1?'访客接待':'茶水间','电梯厅','卫生间','楼梯'][i-8];
      }
      room.lines=[no,room.label];spaces.push(room);
    }
  }
}
validateHq3dLayout({buildings});
if(new Set(buildings.map(b=>b.name)).size!==buildings.length)throw Error('楼栋名称必须唯一');
mkdirSync('server/data',{recursive:true});
for(const [name,value] of Object.entries({'meeting-rooms':rooms,'hq3d-floorplan':{buildings}})){
  writeFileSync('server/data/'+name+'.json',JSON.stringify(value,null,2)+'\n');
}
console.log('生成楼栋',buildings.length,'会议室',rooms.length);
