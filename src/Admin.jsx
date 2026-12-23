import {useActionDialog} from './ActionDialog.jsx';
import React,{useEffect,useState} from 'react';
import {CalendarDays,ClipboardList,RefreshCw,LogOut,Truck,Tractor,LockKeyhole} from 'lucide-react';
import './admin.css';

const labels = {new:'Новая',processing:'В обработке',confirmed:'Подтверждена',in_progress:'В работе',completed:'Выполнена',cancelled:'Отменена',spam:'Спам'};
const hours = Array.from({length:24},(_,i)=>i);
const clock = h=>String(h).padStart(2,'0')+':00';
const dateLabel = day=>day?.split('-').reverse().join('.');
const machines = {tractor:'ТРАКТОР',kamaz:'КАМАЗ'};

function Schedule({data,run,busy,version,ask}) {
  const [machine,setMachine] = useState('tractor');
  const [date,setDate] = useState(data.today);
  const day = date || data.today;
  const [draft,setDraft] = useState(null);
  useEffect(()=>setDraft(null),[version]);
  const current = data.hours.filter(h=>h.machine===machine && h.day===day);
  const previous = current.map(h=>h.hour);
  const selected = draft ?? previous;
  const booked = current.filter(h=>h.booking).map(h=>h.hour);
  const published = [...new Set(data.hours.filter(h=>h.machine===machine).map(h=>h.day))];
  function switchTo(fn) {
    if (!draft) return fn();
    ask({title:'Сбросить изменения?',description:'Выбранные часы не сохранены. При переходе изменения расписания будут потеряны.',
      action:'Сбросить',danger:true,onAccept:()=>{setDraft(null);fn();}});
  }
  function preset(list) { setDraft([...new Set([...booked,...list])]); }
  return <section className="desk-card">
    <div className="desk-machines">{Object.entries(machines).map(([m,title])=>
      <button key={m} aria-pressed={machine===m} onClick={()=>switchTo(()=>setMachine(m))}>
        {m==='tractor'?<Tractor/>:<Truck/>}{title}</button>)}</div>
    <div className="desk-row">
      <label>Рабочая дата<input type="date" min={data.today} value={date} onChange={e=>{const next=e.target.value;switchTo(()=>setDate(next));}}/></label>
      <div className="desk-row">
        <button onClick={()=>preset(hours.slice(8,18))}>08:00 – 18:00</button>
        <button onClick={()=>preset(hours)}>Весь день</button>
        <button onClick={()=>preset([])}>Выходной</button>
      </div>
    </div>
    <p>Один блок — один час по Нягани. Оранжевым отмечены часы работы. Занятые часы закреплены за заявкой.</p>
    <div className="desk-hours">{hours.map(h=>{
      const booking = current.find(r=>r.hour===h)?.booking;
      return <button key={h} disabled={!!booking} aria-pressed={selected.includes(h)}
        onClick={()=>setDraft(selected.includes(h)?selected.filter(v=>v!==h):[...selected,h])}>
        {clock(h)}<small>{booking ? '№ '+booking : selected.includes(h)?'Открыто':'Закрыто'}</small>
      </button>;
    })}</div>
    <div className="desk-row">
      <span>Рабочих часов — {selected.length} · Занято — {booked.length}</span>
      <button className="primary" disabled={busy || !draft || !date || day<data.today}
        onClick={async()=>{if(await run('hours',{day,machine,hours:selected,previous}))setDraft(null);}}>Сохранить часы</button>
    </div>
    <h3>Дни в расписании</h3>
    <div className="desk-dates">{published.length ? published.map(d=>
      <button key={d} aria-pressed={day===d} onClick={()=>switchTo(()=>setDate(d))}>{dateLabel(d)}</button>
    ) : <p>Выберите дату и сохраните рабочие часы.</p>}</div>
  </section>;
}

function Requests({data,run,ask}) {
  function changeStatus(r,status) {
    const onAccept=()=>run('request',{id:r.id,status});
    const options={
      completed:['Завершить','Оставшиеся полные часы снова станут доступны для бронирования.'],
      cancelled:['Отменить заявку','Забронированные часы освободятся. Заявка останется в истории.'],
      spam:['Отметить как спам','Часы освободятся. Номер клиента останется без изменений.']
    }[status];
    if (!options) return onAccept();
    const [action,description]=options;
    ask({title:action+' №'+r.id+'?',description,action,danger:status!=='completed',onAccept});
  }
  const [filter,setFilter] = useState('');
  const [query,setQuery] = useState('');
  const items = data.requests.filter(r=>(!filter || r.status===filter) &&
    [r.phone,r.address,r.service,r.id].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="desk-filters">
      <input type="search" aria-label="Поиск заявок" placeholder="Номер заявки, телефон, адрес или услуга" value={query} onChange={e=>setQuery(e.target.value)}/>
      <select aria-label="Фильтр по статусу" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">Все статусы</option>
        {Object.entries(labels).map(([v,name])=><option key={v} value={v}>{name}</option>)}
      </select>
    </div>
    {!items.length && <p>Заявок не найдено.</p>}
    {items.map(r=><article key={r.id} className="desk-card desk-order">
      <div>
        <b>№ {r.id} · {r.service}</b>
        <p>{dateLabel(r.day)} {r.time} {r.duration ? '· '+r.duration+' ч' : '· Без брони'}<br/>{r.address}</p>
        {r.finished && <p>Завершено {r.finished} · Освобождено {r.released_hours} ч</p>}
        <a href={'tel:'+r.phone}>{r.phone}</a>
        {r.comment && <p>{r.comment}</p>}
      </div>
      <div>
        {r.status==='in_progress' && <button className="primary" onClick={()=>changeStatus(r,'completed')}>Завершить сейчас</button>}
        <select aria-label={'Статус заявки '+r.id} value={r.status} onChange={e=>changeStatus(r,e.target.value)}>
          {Object.entries(labels).map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </select>
        <button onClick={()=>ask({
          title:r.blocked?'Разблокировать номер?':'Заблокировать номер?',
          description:r.phone+(r.blocked?' снова сможет отправлять заявки.':' больше не сможет отправлять заявки.'),
          action:r.blocked?'Разблокировать':'Заблокировать',danger:!r.blocked,
          onAccept:()=>run('request',{id:r.id,blocked:!r.blocked})
        })}>{r.blocked?'Разблокировать номер':'Заблокировать номер'}</button>
        <button className="delete-request" onClick={()=>ask({
          title:'Удалить заявку №'+r.id+'?',action:'Удалить',danger:true,
          description:'Часы освободятся, а бот удалит карточки из Telegram. Восстановить заявку будет невозможно.',
          onAccept:()=>run('request/delete',{id:r.id,status:r.status})
        })}>Удалить заявку</button>
      </div>
    </article>)}
  </>;
}

export default function Admin() {
  const [ask,dialog]=useActionDialog();
  const [data,setData] = useState(null);
  const [busy,setBusy] = useState(true);
  const [tab,setTab] = useState('schedule');
  const [note,setNote] = useState('');
  const [version,setVersion] = useState(0);
  async function run(path,body) {
    setBusy(true);
    setNote('');
    async function api(route,payload) {
      const response=await fetch('/api/admin/'+route,payload ? {
        method:'POST',headers:{'Content-Type':'application/json','X-Rental-Admin':'1'},body:JSON.stringify(payload)
      }:{});
      if(response.status===401)setData(null);
      const result=await response.json();
      if(!response.ok)throw new Error(result.error || 'Ошибка запроса');
      return result;
    }
    try {
      if(path)await api(path,body);
      if(path==='logout'){setData(null);return true;}
      setData(await api('data'));
      if(!path)setVersion(v=>v+1);
      if(path==='hours')setNote('Расписание сохранено.');
      if(path==='request/delete')setNote('Заявка №'+body.id+' удалена.');
      if(path==='request')setNote('Заявка обновлена.');
      return true;
    } catch(e){setNote(e.message);return false;}
    finally{setBusy(false);}
  }
  useEffect(()=>{run();},[]);
  const loggedIn = !!data;
  useEffect(()=>{
    if (!loggedIn || busy) return;
    let active=true, loading=false;
    async function refresh(){
      if(document.hidden || loading) return;
      loading=true;
      try {
        const response=await fetch('/api/admin/data');
        if(response.status===401 && active) setData(null);
        if(!response.ok) return;
        const latest=await response.json();
        if(active) setData(latest);
      } catch { /* Retry on the next tick without interrupting an edit. */ }
      finally { loading=false; }
    }
    const timer=setInterval(refresh,5000);
    window.addEventListener('focus',refresh);
    return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[loggedIn,busy]);
  const schedule = tab==='schedule';
  const count = data?.requests.filter(r=>r.status==='new').length;
  return <div className="desk">
    {data && dialog}
    <header className="desk-row"><a href="/"><Truck/> Аренда техники · Нягань</a>
      {data && <button disabled={busy} onClick={()=>run('logout',{})}><LogOut size={17}/> Выйти</button>}
    </header>
    {!data ? <form className="desk-card desk-login" onSubmit={e=>{e.preventDefault();run('login',{password:e.target.elements.password.value});}}>
      <LockKeyhole size={32}/><h1>Вход для сотрудников</h1>
      <label>Пароль администратора<input type="password" autoComplete="current-password" required name="password"/></label>
      <p role="status">{note}</p><button disabled={busy} className="primary">Войти</button>
    </form> : <>
      <div className="desk-row"><h1>Диспетчерская</h1>
        <button disabled={busy} onClick={()=>run()}><RefreshCw size={17}/> Обновить</button>
      </div>
      <fieldset disabled={busy}>
        <nav className="desk-tabs">
          <button aria-pressed={schedule} onClick={()=>{setTab('schedule');setNote('');}}><CalendarDays size={18}/> Расписание</button>
          <button aria-pressed={!schedule} onClick={()=>{setTab('requests');run();}}><ClipboardList size={18}/> Заявки · {count}</button>
        </nav>
        <p role="status">{busy?'Обновление…':note}</p>
        {schedule ? <Schedule ask={ask} version={version} data={data} busy={busy} run={run}/> : <Requests ask={ask} data={data} run={run}/>}
      </fieldset>
    </>}
  </div>;
}
