export function mountMoves(dialog,desks,directory,operations,api,refresh){
  const section=document.createElement('details');
  section.innerHTML=`<summary>固定工位与部门搬迁</summary>
    <p>选择目标部门，然后逐行指定固定使用人。改为共享可释放原座位。</p>
    <label>目标部门<select id="moveDept"><option value="">全部部门</option></select></label>
    <p id="moveEstimate"></p>
    <div id="moveRows"></div>
    <label>调整原因<input maxlength="512" id="moveNote"></label>
    <button id="submitMove">提交整批调整</button><output role="status"></output>`;
  dialog.querySelector('aside').prepend(section);
  const dept=section.querySelector('#moveDept'),rows=section.querySelector('#moveRows'),message=section.querySelector('output');
  const users=directory.people;
  const current=id=>operations.assignments.find(a=>a.resourceId===id)?.userId||'';
  const names=new Map(users.map(u=>[u.id,u.name]));
  for(const name of [...new Set(users.map(u=>u.department))])dept.add(new Option(name,name));
  function estimate(){
    const info=section.querySelector('#moveEstimate');
    if(!dept.value){info.textContent='选择部门可预览调座后的固定工位缺口。';return;}
    const people=users.filter(u=>u.department===dept.value);
    const seats=new Set([...rows.querySelectorAll('select')].map(s=>s.value));
    const assigned=people.filter(u=>seats.has(u.id)).length;
    info.textContent='按每人一席估算 · 在册 '+people.length+' 人 · 调整后已分配 '+assigned+' 人 · 缺口 '+(people.length-assigned)+' 席';
  }
  rows.onchange=estimate;
  function build(){
    rows.replaceChildren();
    for(const desk of desks.filter(d=>d.roomUid)){
      const original=current(desk.resourceId);
      const label=document.createElement('label');
      label.textContent=desk.name+' · '+(original?names.get(original)||'停用人员':'共享');
      const select=document.createElement('select');
      select.dataset.id=desk.resourceId;
      select.add(new Option('共享工位',''));
      for(const u of users){
        if(!dept.value||u.department===dept.value||original===u.id)
          select.add(new Option(u.name+' · '+u.department+' · '+u.id,u.id));
      }
      if(original&&!names.has(original))select.add(new Option('原使用人已停用',original));
      select.value=original;
      label.append(select);rows.append(label);
    }
    estimate();
    if(!rows.childElementCount)rows.textContent='请先在平面图定位工位。';
  }
  build();dept.onchange=build;
  section.querySelector('#submitMove').onclick=async()=>{
    const items=[],preview=[];
    for(const select of rows.querySelectorAll('select')){
      const d=desks.find(r=>r.resourceId===select.dataset.id);
      const old=current(d.resourceId);
      if(old===select.value)continue;
      items.push({resourceId:d.resourceId,revision:d.revision,userId:select.value});
      preview.push(d.name+' · '+(names.get(old)||old||'共享')+' → '+select.selectedOptions[0].text);
    }
    const note=section.querySelector('input').value.trim();
    if(!note||!items.length){message.textContent='请修改分配并填写原因';return;}
    if(!confirm('确认提交以下调整？\n'+preview.join('\n')))return;
    dialog.inert=true;
    try{
      const result=await api('POST','/api/hq3d/desks/assign',{items,note,department:dept.value},false);
      await refresh();
      section.querySelector('input').value='';
      message.textContent='已调整 '+result.count+' 个工位，批次 '+result.batchId;
    }catch(error){message.textContent=error.message;}
    finally{dialog.inert=false;}
  };
  return build;
}
