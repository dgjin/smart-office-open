import {rectangle,validatePolygon,polygonArea,bounds} from './space-geometry.js';

export async function openPlan(building,floor,selected,api,mappings) {
  const path='/api/hq3d/layout/';
  const query=new URLSearchParams({scope:'FLOOR',buildingId:building.id,floorNo:floor.floorNo});
  const layout=await api('GET',path+'export?'+query,undefined,false);
  const check=async()=> (await api('POST',path+'preflight',{layout},false)).report;
  const base=await check();
  if(!base.ok || base.hasChanges) throw Error('楼层版本已变化，请刷新后重试');
  const level=layout.building.floors[0];
  const rooms=level.rooms;
  if(!rooms.length) throw Error('本层没有可编辑的房间');
  const shapes=new Map(Object.entries(level.model?.boundaries || {}));
  let room=rooms.find(r=>r.uid===selected?.uid)||rooms[0];
  const dialog=document.createElement('dialog');
  dialog.id='planStudio';
  dialog.setAttribute('aria-labelledby','planTitle');
  dialog.innerHTML=`
    <header><h2 id="planTitle"></h2><button id="exitPlan">关闭</button></header>
    <main><section><label>空间图层<select id="planLayer"><option value="edit">边界编辑</option><option value="dept">部门分布</option><option value="occ">分配状态</option><option value="rate">近 30 天预约利用率</option></select></label>
    <div id="planLegend"></div><svg aria-label="空间平面图"></svg>
    <p>拖动蓝点调整边界，拖动选中区域平移。点击橙点加顶点，双击蓝点删除。坐标原点位于左上角。</p></section>
    <aside>
    <label>选择空间<select id="planRoom"></select></label>
    <div class="axes"><label>图宽（米）<input type="number" id="planWidth" min="0.01" step="0.01"></label>
    <label>进深（米）<input type="number" id="planDepth" min="0.01" step="0.01"></label></div>
    <label>校准依据<input id="planSource" maxlength="200" placeholder="图纸编号或测量记录"></label>
    <label>网格吸附<select id="planGrid"><option value="0">关闭</option><option>0.1</option><option>0.5</option><option>1</option></select> 米</label>
    <strong id="planArea"></strong><small>几何计算值仅供校对，核定面积保持不变。</small>
    <svg id="iso" viewBox="-140 -90 280 170" aria-label="三维轮廓预览"></svg>
    <div><button id="undoPoint">撤销边界编辑</button> <button id="resetPoint">原始矩形</button></div>
    <details><summary>矩形拆分与合并</summary>
    <p>仅支持等分或共用完整边的矩形。新空间使用新 UID，需另行分配及绑定。</p>
    <button id="cutX">左右等分</button> <button id="cutY">上下等分</button>
    <label>相邻房间<select id="neighbor"></select></label><button id="joinRoom">合并矩形</button>
    <button id="undoRelation">撤销拆合</button></details>
    <output aria-live="polite"></output><button id="planApply">预检并保存楼层</button>
    </aside></main>`;
  const get=s=>dialog.querySelector(s);
  const svg=get('svg'), list=get('#planRoom'), msg=get('output');
  get('h2').textContent=building.name+' · '+floor.tag+'　二维建模';
  const w=get('#planWidth'),h=get('#planDepth'),source=get('#planSource');
  w.value=level.model?.width||''; h.value=level.model?.depth||''; source.value=level.model?.source||'';

  const undo=[];
  const pts=r=>shapes.get(r.uid) || rectangle(r);
  let dirty=false,drag=null,ratio,relation=null,rates,previousRates;
  const layer=get('#planLayer'),legend=get('#planLegend'),neighbor=get('#neighbor');
  const profiles=new Map(floor.rooms.map(r=>[r.uid,r]));
  const palette=new Map();
  const unknown='#d7dfe6';
  function color(r){
    const profile=profiles.get(r.uid);
    if(layer.value==='edit')return room===r?'#a2ded4':'#e3ebf1';
    if(layer.value==='dept'){
      const name=profile?.dept;
      if(!name)return unknown;
      if(!palette.has(name))palette.set(name,'hsl('+Math.round(palette.size*137.5%360)+' 46% 73%)');
      return palette.get(name);
    }
    if(layer.value==='occ')return ({vacant:'#68bd98',reserved:'#ecbb67',pending:'#db987b',borrowed:'#bca8da',inuse:'#76a3da'})[profile?.occ]||unknown;
    const pct=rates?.get(mappings?.[r.uid]?.resourceId);
    return pct==null?unknown:pct<30?'#9cd9c4':pct<70?'#f7ca76':'#d77865';
  }
  layer.onchange=async()=>{
    if(layer.value==='rate'&&!rates){
      const end=new Date(),start=new Date(+end-30*86400000);
      try{
        const period=async(from,to)=>{
          const report=await api('GET','/api/reports?'+new URLSearchParams({start:from.toISOString(),end:to.toISOString()}),undefined,false);
          return new Map(report.rows.filter(r=>r.dimension==='RESOURCE'&&r.availableHours>0).map(r=>[r.id,r.utilization]));
        };
        [rates,previousRates]=await Promise.all([period(start,end),period(new Date(+start-30*86400000),start)]);
      }catch(e){msg.textContent=e.message;layer.value='edit';}
    }
    draw();
  };
  function refreshOptions(){
    list.replaceChildren();neighbor.replaceChildren();
    for(const r of rooms){
      const name=[r.no,r.label].filter(Boolean).join(' · ');
      list.add(new Option(name,r.uid));neighbor.add(new Option(name,r.uid));
    }
  }
  refreshOptions();
  function restructure(originals,boxes){
    if(relation || originals.some(r=>shapes.has(r.uid)||mappings?.[r.uid])){
      msg.textContent='每批支持一组拆合，须使用未绑定的原始矩形。';return;
    }
    const targets=boxes.map((box,i)=>({
      ...box,uid:crypto.randomUUID(),no:'',label:'新空间 '+(i+1),cat:room.cat,
      lines:['新空间 '+(i+1)],dept:'',person:'',notes:'',frac:box.nw*box.nd
    }));
    relation={before:rooms.slice(),room,undo:undo.slice()};
    undo.length=0;
    layout.lineage=[{from:originals.map(r=>r.uid),to:targets.map(r=>r.uid)}];
    rooms.splice(0,rooms.length,...rooms.filter(r=>!originals.includes(r)),...targets);
    room=targets[0];dirty=true;refreshOptions();draw();
    msg.textContent='草稿已更新。保存后请在房间资料中补充名称及分配信息。';
  }
  function split(horizontal){
    const {nx,nz,nw,nd}=room;
    const box={nx,nz,nw:horizontal?nw/2:nw,nd:horizontal?nd:nd/2};
    restructure([room],[box,{...box,nx:horizontal?nx+nw/2:nx,nz:horizontal?nz:nz+nd/2}]);
  }
  get('#cutX').onclick=()=>split(true);
  get('#cutY').onclick=()=>split(false);
  get('#joinRoom').onclick=()=>{
    const b=rooms[neighbor.selectedIndex],a=room;
    const eq=(x,y)=>Math.abs(x-y)<1e-6;
    const side=eq(a.nz,b.nz)&&eq(a.nd,b.nd)&&(eq(a.nx+a.nw,b.nx)||eq(b.nx+b.nw,a.nx));
    const above=eq(a.nx,b.nx)&&eq(a.nw,b.nw)&&(eq(a.nz+a.nd,b.nz)||eq(b.nz+b.nd,a.nz));
    if(a===b||a.cat!==b.cat||!(side||above)){msg.textContent='请选择同类且完整共边的相邻房间';return;}
    restructure([a,b],[bounds([...rectangle(a),...rectangle(b)])]);
  };
  get('#undoRelation').onclick=()=>{
    rooms.splice(0,rooms.length,...relation.before);room=relation.room;
    layout.lineage[0].to.forEach(uid=>shapes.delete(uid));
    undo.splice(0,undo.length,...relation.undo);relation=null;delete layout.lineage;
    refreshOptions();msg.textContent='';draw();
  };
  function draw(){
    list.value=room.uid;
    get('#undoRelation').disabled=!relation;
    palette.clear();
    const W=Number(w.value),H=Number(h.value);
    const scaled=W>0&&H>0;
    ratio=scaled?H/W:1/building.aspect;
    svg.setAttribute('viewBox',[-18,-18,1036,1000*ratio+36].join(' '));
    const xy=([x,y])=>[x*1000,y*1000*ratio];
    const points=pts(room);
    svg.innerHTML=rooms.map((r,i)=>'<polygon data-room="'+i+'" points="'+pts(r).map(xy).join(' ')+'" fill="'+color(r)+'" stroke="#6a8295" stroke-width="1.5"/>').join('');
    legend.replaceChildren();
    if(layer.value==='dept'){
      for(const [name,fill] of palette){
        const label=document.createElement('span');label.style.background=fill;label.textContent=name;legend.append(label);
      }
    }else if(layer.value==='rate'){
      const pct=rates?.get(mappings?.[room.uid]?.resourceId);
      const prev=previousRates?.get(mappings?.[room.uid]?.resourceId);
      const delta=prev==null||pct==null?'':' · 变化 '+(pct>prev?'+':'')+(pct-prev).toFixed(1)+' 个百分点';
      legend.textContent='绿 <30% · 黄 30–<70% · 红 ≥70% · 灰无数据　当前 '+(pct==null?'无数据':pct+'%')+' · 前30天 '+(prev==null?'无数据':prev+'%')+delta;
    }else if(layer.value==='occ'){
      legend.textContent='绿空置 · 黄预留 · 橙待退 · 紫借用 · 蓝在用或其他（台账推断）';
    }
    if(layer.value==='edit') points.forEach((a,i)=>{
      const b=points[(i+1)%points.length], [x,y]=xy(a),[u,v]=xy(b);
      const cx=(x+u)/2,cy=(y+v)/2;
      svg.insertAdjacentHTML('beforeend','<circle data-add="'+i+'" cx="'+cx+'" cy="'+cy+'" r="6" fill="#cc711b"/><circle data-point="'+i+'" cx="'+x+'" cy="'+y+'" r="9" fill="#1559ad" stroke="white" stroke-width="2"/>');
      if(scaled && Math.hypot(u-x,v-y)>45) svg.insertAdjacentHTML('beforeend','<text x="'+cx+'" y="'+(cy-12)+'" text-anchor="middle" font-size="15" pointer-events="none">'+(Math.hypot(u-x,v-y)*W/1000).toFixed(2)+' m</text>');
    });
    get('#planArea').textContent=scaled?'计算面积 '+(polygonArea(points)*W*H).toFixed(2)+' ㎡':'填写整层图幅尺寸后计算面积';
    const box=bounds(points),k=110/Math.max(box.nw,box.nd*ratio,0.001);
    const top=points.map(([x,y])=>{
      const dx=(x-box.nx-box.nw/2)*k,dy=(y-box.nz-box.nd/2)*ratio*k;
      return [dx-dy,(dx+dy)*0.48-12];
    });
    const down=([x,y])=>[x,y+25];
    get('#iso').innerHTML=top.map((a,i)=>{const b=top[(i+1)%top.length];return '<polygon fill="#287673" stroke="#175d60" points="'+[a,b,down(b),down(a)].join(' ')+'"/>';}).join('')+'<polygon fill="#90dfcc" stroke="#175d60" points="'+top.join(' ')+'"/>';
    get('#undoPoint').disabled=!undo.length;
  }
  function remember(){undo.push([room,shapes.get(room.uid)]);dirty=true;msg.textContent='';}
  function change(next){
    try{validatePolygon(next);remember();shapes.set(room.uid,next);draw();}
    catch(e){msg.textContent=e.message;}
  }
  svg.onpointerdown=e=>{
    const {room:index,point,add}=e.target.dataset;
    if(index!=null && rooms[index]!==room){room=rooms[index];draw();return;}
    const points=pts(room);
    if(add!=null){
      const i=Number(add),a=points[i],b=points[(i+1)%points.length];
      const next=points.slice();next.splice(i+1,0,[(a[0]+b[0])/2,(a[1]+b[1])/2]);change(next);return;
    }
    if(layer.value!=='edit'||(point==null&&index==null))return;
    drag={point,points,x:e.clientX,y:e.clientY};svg.setPointerCapture(e.pointerId);
  };
  svg.onpointermove=e=>{
    if(!drag)return;
    const dx=(e.clientX-drag.x)/svg.getScreenCTM().a/1000,dy=(e.clientY-drag.y)/svg.getScreenCTM().d/1000/ratio;
    if(!drag.moved && Math.abs(dx)+Math.abs(dy)<0.001)return;
    drag.moved=true;
    const grid=Number(get('#planGrid').value);
    const snap=(n,size)=>grid&&size>0 ? Math.round(n*size/grid)*grid/size : n;
    const moving=drag.point==null;
    const clamp=n=>Math.min(1,Math.max(0,n));
    shapes.set(room.uid,drag.points.map(([x,y],i)=>moving?[x+snap(dx,+w.value),y+snap(dy,+h.value)]:
      i===Number(drag.point)?[clamp(snap(x+dx,+w.value)),clamp(snap(y+dy,+h.value))]:[x,y]));
    draw();
  };
  svg.onpointercancel=svg.onpointerup=()=>{
    if(drag?.moved){const next=pts(room);shapes.set(room.uid,drag.points);change(next);draw();}
    drag=null;
  };
  svg.ondblclick=e=>{if(e.target.dataset.point!=null)change(pts(room).filter((_,i)=>i!==Number(e.target.dataset.point)));};
  list.onchange=()=>{room=rooms[list.selectedIndex];draw();};
  w.oninput=h.oninput=source.oninput=()=>{dirty=true;draw();};
  get('#undoPoint').onclick=()=>{const [r,old]=undo.pop();room=r;if(old)shapes.set(r.uid,old);else shapes.delete(r.uid);draw();};
  get('#resetPoint').onclick=()=>{remember();shapes.delete(room.uid);draw();};
  dialog.onkeydown=e=>e.stopPropagation();
  const close=()=>{if(!dirty||confirm('放弃未保存的楼层编辑？'))dialog.close();};
  dialog.oncancel=e=>{e.preventDefault();if(!dialog.inert)close();};
  dialog.onclose=()=>dialog.remove();
  get('#exitPlan').onclick=close;
  get('#planApply').onclick=async e=>{
    if(!(w.value>0&&h.value>0&&source.value.trim())){msg.textContent='请填写图宽、进深和校准依据';return;}
    const button=e.currentTarget;
    if(relation){
      for(const uid of layout.lineage[0].to){
        const target=rooms.find(r=>r.uid===uid);
        const name=prompt('填写新空间名称',target.label)?.trim();
        if(!name)return;
        target.label=name;target.lines=[name];
      }
      refreshOptions();draw();
    }
    dialog.inert=true;
    button.disabled=true;
    try{
      level.model={width:+w.value,depth:+h.value,source:source.value.trim(),boundaries:Object.fromEntries(shapes)};
      level.rooms=rooms.map(r=>shapes.has(r.uid)?{...r,...bounds(pts(r))}:r);
      const report=await check();
      if(!report.ok)throw Error(report.errors[0].message);
      if(report.baselineHash!==base.baselineHash)throw Error('楼层已被更新，请重新打开');
      if(!report.hasChanges)throw Error('未发现变更');
      const warnings=report.warnings.map(item=>item.message);
      if(relation)warnings.unshift('将停用 '+report.counts.retired+' 间，新增 '+report.counts.created+' 间。原人员和档案不自动继承。');
      msg.textContent=warnings.join(' · ');
      if(!confirm(['确认发布 '+floor.tag+' 的校准模型？',...warnings].join('\n')))return;
      await api('POST',path+'import',{layout,baselineHash:base.baselineHash},false);
      const url=new URL(location.href);
      url.searchParams.set('buildingId',building.id);
      url.searchParams.set('floorNo',floor.floorNo);
      url.searchParams.set('roomUid',room.uid);
      if(location.href===url.href)location.reload();else location.replace(url);
    }catch(error){msg.textContent=error.message;}
    finally{button.disabled=false;dialog.inert=false;}
  };
  document.body.append(dialog);dialog.showModal();draw();
}
