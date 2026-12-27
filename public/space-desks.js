import {mountMoves} from './desk-move.js';
import {containsDesk,rectangle} from './space-geometry.js';

const status = {MATCH:'已核对',PENDING:'待核对',ISSUE:'存在差异'};
const colors = {MATCH:'#087968',PENDING:'#235aa7',ISSUE:'#bd4326'};

export async function deskPanel(buildings,initialFloor,api,targetDesk){
  const path='/api/hq3d/desks';
  const [operations,directory]=await Promise.all([api('GET',path,undefined,false),api('GET','/api/hq3d/allocation-directory',undefined,false)]);
  const {desks}=operations;
  const names=new Map(directory.people.map(u=>[u.id,u.name]));
  function owner(id){
    const assigned=operations.assignments.find(a=>a.resourceId===id);
    return assigned?'固定 · '+(names.get(assigned.userId)||'原人员已停用'):'共享';
  }
  const dialog=document.createElement('dialog');
  dialog.id='planStudio';
  dialog.setAttribute('aria-labelledby','deskTitle');
  dialog.innerHTML=`<header><h2 id="deskTitle">工位定位与现场盘点</h2><button id="deskExit">关闭</button></header>
    <main><section>
      <label>楼栋与楼层<select id="deskFloor"></select></label>
      <p id="deskCounts"></p><svg aria-label="工位位置图"></svg>
      <p>浅绿色为可定位的办公空间。选择工位后点击房间内部放置，橙色十字表示尚未保存。</p>
    </section><aside>
      <small id="repairStats"></small>
      <label hidden id="repairQueue">待整改工单<select id="deskRepairs"></select></label>
      <label>工位资源<select id="deskResource"></select></label>
      <strong id="deskInfo"></strong><small id="deskLast"></small>
      <div id="repairFields" hidden>
        <label>整改责任人<select id="repairOwner"><option value="">请选择</option></select></label>
        <label>截止时间（本地）<input id="repairDue" type="datetime-local"></label>
        <button id="assignRepair">分派并通知</button>
      </div>
      <button id="locateDesk">查看原位置</button>
      <label>盘点说明或整改结果<input id="deskNote" maxlength="512"></label>
      <button id="placeDesk">保存新位置</button>
      <button id="matchDesk">现场一致</button>
      <button id="issueDesk">登记差异</button>
      <button id="removeDesk">解除定位</button>
      <output role="status"></output>
      <div><button id="deskCode">工位二维码</button> <button id="deskHistory">最近记录</button></div>
      <div id="deskDetails"></div>
      <a href="/api/hq3d/layout/inventory" download="空间与工位盘点.xlsx">下载盘点工作簿</a>
    </aside></main>`;
  const get=s=>dialog.querySelector(s);
  const floors=buildings.flatMap(b=>b.floors.map(f=>({b,f})));
  const floorList=get('#deskFloor'), deskList=get('#deskResource'), svg=get('svg'), note=get('#deskNote'), message=get('output');
  floors.forEach(({b,f},i)=>floorList.add(new Option(b.name+' · '+f.tag,String(i))));
  floorList.selectedIndex=floors.findIndex(({f})=>f===initialFloor);
  const index=new Map();
  floors.forEach(({b,f},i)=>f.rooms.forEach(r=>index.set(r.uid,{r,f,i,label:[b.name,f.tag,r.no,r.label].filter(Boolean).join(' ')})));
  const selected=()=>desks[deskList.selectedIndex];
  const current=()=>floors[floorList.selectedIndex];
  const eligible=r=>['office','exec','open'].includes(r.cat);
  const polygon=(r,f)=>f.model?.boundaries?.[r.uid]??rectangle(r);
  let draft=null,height;
  for(const user of directory.people)get('#repairOwner').add(new Option(user.name+' · '+user.department+' · '+user.id,user.id));
  const overdue=ticket=>ticket.dueAt && Date.parse(ticket.dueAt)<=Date.now();
  function populate(){
    get('#repairStats').textContent='全部工单 · 待整改 '+operations.repairs.length+' · 逾期 '+operations.repairs.filter(overdue).length+' · 已结单 '+operations.resolved;
    const queue=get('#deskRepairs');
    queue.replaceChildren(new Option('选择工单查看位置',''));
    for(const repair of operations.repairs){
      const i=desks.findIndex(d=>d.resourceId===repair.resourceId);
      if(i>=0)queue.add(new Option((overdue(repair)?'逾期 ':'')+'#'+repair.id+' · '+desks[i].name+' · '+repair.issue,String(i)));
    }
    get('#repairQueue').hidden=queue.length===1;
    queue.onchange=()=>{
      if(!queue.value)return;
      deskList.selectedIndex=Number(queue.value);
      const location=index.get(selected().roomUid);
      if(location)floorList.selectedIndex=location.i;
      queue.value='';
      reset();
    };
    const previous=deskList.selectedIndex;
    deskList.replaceChildren(...desks.map((d,i)=>new Option([d.name,owner(d.resourceId),d.roomUid?status[d.inspection]:'未定位'].join(' · '),String(i))));
    if(desks.length)deskList.selectedIndex=Math.max(0,previous);
  }
  function render(){
    const {b,f}=current(), desk=selected();
    height=1000*(f.model?f.model.depth/f.model.width:1/b.aspect);
    svg.setAttribute('viewBox','-18 -18 1036 '+(height+36));
    svg.innerHTML=f.rooms.map(r=>'<polygon points="'+polygon(r,f).map(([x,y])=>[x*1000,y*height]).join(' ')+'" fill="'+(eligible(r)?'#d1ede3':'#e9eef3')+'" stroke="#6a8295"/>').join('');
    const text=(x,y,content,size,fill)=>{
      const t=document.createElementNS(svg.namespaceURI,'text');
      t.setAttribute('x',x);t.setAttribute('y',y);t.setAttribute('fill',fill);
      t.setAttribute('text-anchor','middle');t.setAttribute('font-size',size);
      t.textContent=content;svg.append(t);
    };
    for(const r of f.rooms)if(r.nw>.055&&r.nd*height>25)text(r.nx*1000+r.nw*500,r.nz*height+17,(r.no||r.label).slice(0,5),13,'#2e5147');
    const onFloor=desks.filter(d=>index.get(d.roomUid)?.f===f);
    for(const d of onFloor){
      const x=d.x*1000,y=d.y*height;
      svg.insertAdjacentHTML('beforeend','<circle cx="'+x+'" cy="'+y+'" r="10" stroke="'+(d===desk?'#0f172a':'white')+'" stroke-width="3" fill="'+colors[d.inspection]+'"/>');
      text(x,y+29,d.name,15,'#1b3041');
    }
    if(draft)text(draft.x*1000,draft.y*height+9,'✛',30,'#c46a05');
    get('#deskCounts').textContent='本层 '+onFloor.length+' 个工位 · 差异 '+onFloor.filter(d=>d.inspection==='ISSUE').length+' · 全部未定位 '+desks.filter(d=>!d.roomUid).length;
    const ticket=operations.repairs.find(r=>r.resourceId===desk?.resourceId);
    get('#repairFields').hidden=!ticket;
    get('#repairOwner').value=ticket?.ownerId||'';
    const due=ticket?.dueAt ? new Date(ticket.dueAt) : null;
    get('#repairDue').value=due?new Date(+due-due.getTimezoneOffset()*60000).toISOString().slice(0,16):'';
    get('#deskInfo').textContent=desk?[owner(desk.resourceId),desk.reserved?'当前有预约':'',ticket&&overdue(ticket)?'已逾期':'',ticket?'待整改 #'+ticket.id+' '+ticket.issue:'',desk.location,index.get(desk.roomUid)?.label||'未定位',draft?'拟放置 '+index.get(draft.roomUid).label:''].filter(Boolean).join(' · '):'暂无工位，请在资源库新增工位。';
    get('#deskLast').textContent=desk?.updatedAt?[new Date(desk.updatedAt).toLocaleString(),desk.updatedBy,desk.note].filter(Boolean).join(' · '):'';
    get('#deskCode').disabled=get('#deskHistory').disabled=!desk;
    get('#placeDesk').disabled=!draft;
    get('#locateDesk').disabled=!desk?.roomUid;
    for(const id of ['#matchDesk','#issueDesk','#removeDesk'])get(id).disabled=!desk?.roomUid||!!draft;
  }
  const details=get('#deskDetails');
  let request=0;
  async function showDetails(qr){
    const desk=selected(),resourceId=desk.resourceId,token=++request;
    details.textContent='读取中…';
    try{
      const data=qr?await api('POST',path+'/label',{resourceId},false)
        :await api('GET',path+'/history?'+new URLSearchParams({resourceId}),undefined,false);
      if(request!==token)return;
      details.replaceChildren();
      if(qr){
        const image=new Image(156,156),download=document.createElement('a');
        image.src=data.image;image.alt=desk.name+' 工位二维码';
        download.href=data.image;download.download=desk.name+'.png';download.textContent='下载二维码';
        const tip=document.createElement('p');
        tip.textContent=['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'本机地址，仅供本机测试。正式打印请使用内网访问地址。':'扫码前请先在同一浏览器登录管理员账号。';
        details.append(image,download,tip);
      }else{
        if(!data.history.length)details.textContent='尚无操作记录';
        for(const item of data.history){
          const line=document.createElement('p');
          const action={DESK_REPAIR_ASSIGN:'整改分派给 '+(names.get(item.after.userId)||item.after.userId),DESK_ASSIGNMENT:'调拨至 '+(names.get(item.after.userId)||item.after.userId||'共享'),SPACE_DESK_PLACE:'定位',SPACE_DESK_REMOVE:'解除定位',SPACE_DESK_CHECK:status[item.after.inspection]}[item.action];
          line.textContent=[new Date(item.createdAt).toLocaleString(),item.actor,action,index.get(item.after.roomUid)?.label,item.after.note].filter(Boolean).join(' · ');
          details.append(line);
        }
      }
    }catch(error){if(token===request)details.textContent=error.message;}
  }
  get('#deskCode').onclick=()=>showDetails(true);
  get('#deskHistory').onclick=()=>showDetails(false);
  function reset(){request++;details.replaceChildren();draft=null;note.value='';message.textContent='';render();}
  floorList.onchange=deskList.onchange=reset;
  get('#locateDesk').onclick=()=>{floorList.selectedIndex=index.get(selected().roomUid).i;reset();};
  svg.onclick=e=>{
    if(!selected())return;
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const x=point.x/1000,y=point.y/height,{f}=current();
    const hits=f.rooms.filter(r=>eligible(r)&&containsDesk(polygon(r,f),x,y));
    if(hits.length!==1){draft=null;render();message.textContent='请选择单一办公房间的内部，避开边界及重叠区。';return;}
    draft={roomUid:hits[0].uid,x,y};message.textContent='';render();
  };
  async function refresh(){
    const latest=await api('GET',path,undefined,false);
    for(const d of desks)Object.assign(d,latest.desks.find(item=>item.resourceId===d.resourceId));
    operations.assignments=latest.assignments;
    operations.repairs=latest.repairs;
    operations.resolved=latest.resolved;
    document.dispatchEvent(new Event('desk-updated'));
    populate();reset();refreshMoves();
  }
  const refreshMoves=mountMoves(dialog,desks,directory,operations,api,refresh);
  async function save(action,inspection){
    const d=selected();
    if(!confirm([d.name,inspection?status[inspection]:action==='REMOVE'?'解除定位':'定位到 '+index.get(draft.roomUid).label+'，重新待核对'].join(' · ')))return;
    dialog.inert=true;
    try{
      const result=await api('POST',path,{resourceId:d.resourceId,revision:d.revision,action,inspection,note:note.value,...draft},false);
      Object.assign(d,result.desk);
      await refresh();message.textContent='已保存';
    }catch(error){message.textContent=error.message;}
    finally{dialog.inert=false;}
  }
  get('#assignRepair').onclick=async()=>{
    const desk=selected(),ticket=operations.repairs.find(r=>r.resourceId===desk.resourceId);
    const due=new Date(get('#repairDue').value),userId=get('#repairOwner').value;
    if(!userId||!(+due>Date.now())){message.textContent='请选择责任人和未来的截止时间';return;}
    if(!confirm('分派给 '+names.get(userId)+' · 截止 '+due.toLocaleString()+'？'))return;
    dialog.inert=true;
    try{
      await api('POST',path+'/repair',{id:ticket.id,revision:desk.revision,userId,dueAt:due.toISOString()},false);
      await refresh();message.textContent='已分派，站内通知已生成';
    }catch(error){message.textContent=error.message;}
    finally{dialog.inert=false;}
  };
  get('#placeDesk').onclick=()=>save('PLACE');
  get('#removeDesk').onclick=()=>save('REMOVE');
  get('#matchDesk').onclick=()=>save('CHECK','MATCH');
  get('#issueDesk').onclick=()=>save('CHECK','ISSUE');
  get('#deskExit').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();dialog.onkeydown=e=>e.stopPropagation();
  document.body.append(dialog);dialog.showModal();populate();
  if(targetDesk){
    const selectedIndex=desks.findIndex(d=>d.resourceId===targetDesk);
    if(selectedIndex<0){dialog.close();throw Error('工位不存在或已停用');}
    deskList.selectedIndex=selectedIndex;
    const target=index.get(selected().roomUid);
    if(target)floorList.selectedIndex=target.i;
  }
  render();
}
