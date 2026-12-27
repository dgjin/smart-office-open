export const allocationLabels = { ASSIGNED:'已分配', RESERVED:'预留', VACANT:'空置' };

export function openAllocation(room, api) {
  const url = '/api/hq3d/rooms/' + encodeURIComponent(room.uid) + '/allocations';
  const dialog = document.createElement('dialog');
  dialog.id = 'assignment';
  dialog.setAttribute('aria-labelledby','assignment-title');
  dialog.innerHTML = `
    <header><h3 id="assignment-title"></h3><button type="button">关闭</button></header>
    <section><label>查询日期（北京时间）<input type="date" disabled></label>
      <p aria-live="polite">正在读取记录…</p></section>
    <form>
      <label>生效日期<input required name="effectiveOn" type="date"></label>
      <label>调整为<select name="allocation"><option value="ASSIGNED">已分配</option><option value="RESERVED">预留</option><option value="VACANT">空置</option></select></label>
      <label>部门<select name="departmentId"><option value="">按使用人所属部门</option></select></label>
      <label>使用人<select name="personId"></select></label>
      <label>调整原因<input name="reason" maxlength="512" required></label>
      <small>从生效日持续至下一条生效记录。同一天的更正以最后提交为准，原记录保留。</small>
      <button disabled>确认调拨</button>
    </form>
    <output role="status"></output>
    <details><summary>全部记录（按提交顺序倒排）</summary><div></div></details>`;
  const select = selector => dialog.querySelector(selector);
  const form = select('form'), day = select('section input'), submit = select('form button');
  const fields = form.elements;
  const output = select('output');
  const describe = row => [row.effectiveOn, allocationLabels[row.allocation], row.department, row.person].filter(Boolean).join(' · ');
  select('h3').textContent = '空间调拨 · ' + room.label;
  select('header button').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  dialog.onkeydown = event => event.stopPropagation();
  document.body.append(dialog);
  dialog.showModal();
  let revision;
  async function load() {
    day.disabled = true;
    try {
      const state = await api('GET', url + (day.value ? '?asOf=' + day.value : ''), undefined, false);
      day.value = state.asOf;
      select('section p').textContent = state.current ? describe(state.current) : '该日期没有生效记录，无法确认历史分配。';
      if (revision === undefined) {
        fields.effectiveOn.value = state.today;
        const directory = await api('GET','/api/hq3d/allocation-directory',undefined,false);
        const dept = fields.departmentId, person = fields.personId;
        for (const d of directory.departments) dept.add(new Option(d.name,d.id));
        dept.value = state.current?.departmentId || '';
        function populate() {
          const department = directory.departments.find(d=>d.id===dept.value);
          person.replaceChildren(new Option('只分配到部门',''));
          for (const u of directory.people) {
            if (!department || u.department === department.name)
              person.add(new Option(u.name+' · '+u.department+' · '+u.id,u.id));
          }
        }
        dept.onchange = populate;
        populate();
        person.value = state.current?.personId || '';

        revision = state.revision;
        submit.disabled = false;
      }
      select('details div').replaceChildren(...state.history.map(row => {
        const p = document.createElement('p');
        p.textContent = describe(row) + ' ｜ ' + row.reason + ' ｜ ' + row.actorId + ' · ' + new Date(row.createdAt).toLocaleString();
        return p;
      }));
    } catch (error) { output.textContent = error.message; }
    finally { day.disabled = false; }
  }
  day.onchange = load;
  fields.allocation.onchange = () => {
    fields.departmentId.disabled = fields.personId.disabled = fields.allocation.value !== 'ASSIGNED';
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const data = Object.fromEntries(new FormData(form));
    if (data.allocation === 'ASSIGNED' && !data.departmentId && !data.personId) {
      output.textContent = '请填写部门或使用人。';
      return;
    }
    if(data.departmentId) data.department=fields.departmentId.selectedOptions[0].text;
    if(data.personId) data.person=fields.personId.selectedOptions[0].text.split(' · ')[0];
    if (!confirm('确认调整 ' + room.label + '？\n' + describe(data))) return;
    submit.disabled = true;
    try {
      await api('POST', url, {...data,revision}, false);
      location.reload();
    } catch (error) { output.textContent = error.message; submit.disabled = false; }
  };
  load();
}
