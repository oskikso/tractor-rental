import React,{useEffect,useState} from 'react';
import {ArrowLeft,ArrowUpRight,CalendarDays,ChevronDown,Clock3,LogOut,MapPin,Pencil,Plus,ShieldCheck,Truck} from 'lucide-react';
import {AuthModal} from './App.jsx';
import Avatar from './Avatar.jsx';
import {formatPhone} from './phone.js';
import {useActionDialog} from './ActionDialog.jsx';
import './account.css';

const labels={new:'На рассмотрении',processing:'В обработке',confirmed:'Подтверждена',in_progress:'В работе',completed:'Выполнена',cancelled:'Отменена',spam:'Отклонена'};
const archived=r=>['completed','cancelled','spam'].includes(r.status);
const dateLabel=day=>new Date(day+'T12:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});

function Order({order:r}) {
  const image=r.service==='Трактор'?'tractor':r.service.startsWith('КамАЗ')?'kamaz':'combo';
  const end=r.duration && r.time ? String(Number(r.time.slice(0,2))+r.duration).padStart(2,'0')+':00' : null;
  return <details className="account-order">
    <summary>
      <img loading="lazy" src={'/'+image+'-512.avif'} alt=""/>
      <div>
        <div className="account-meta">№ {r.id}<span className={'state '+r.status}>{labels[r.status]}</span></div>
        <h3>{r.service}</h3>
        <div className="account-meta">
          {r.day && <span><CalendarDays/>{dateLabel(r.day)}</span>}
          {r.time && <span><Clock3/>{r.time}{end && ' – '+end}</span>}
        </div>
      </div>
      <ChevronDown className="order-expand"/>
    </summary>
    <div className="order-info">
      {r.address && <p><MapPin size={16}/> {r.address}</p>}
      {r.comment && <p>{r.comment}</p>}
      {!r.address && !r.comment && <p>Дополнительных сведений нет.</p>}
      {['new','processing'].includes(r.status) && <p>Менеджер позвонит, чтобы согласовать выезд.</p>}
    </div>
  </details>;
}

export default function Account(){
  const [user,setUser]=useState(null);
  const [history,setHistory]=useState(false);
  const [editing,setEditing]=useState(false);
  const [busy,setBusy]=useState(false);
  const [auth,setAuth]=useState(null);
  const [error,setError]=useState('');
  const [ask,dialog]=useActionDialog();
  useEffect(()=>{
    if(auth || busy) return;
    const controller=new AbortController();
    let loading=false;
    async function refresh(){
      if(loading || document.hidden) return;
      loading=true;
      try{
        const response=await fetch('/api/account',{signal:controller.signal});
        if(response.status===401){setUser(null);setEditing(false);setAuth('login');return;}
        if(!response.ok) throw new Error();
        const data=await response.json();
        if(!controller.signal.aborted){setUser(data);setError('');}
      }catch{
        if(!controller.signal.aborted)setError('Не удалось обновить данные. Повторим попытку автоматически.');
      }finally{loading=false;}
    }
    refresh();
    const timer=setInterval(refresh,10000);
    window.addEventListener('focus',refresh);
    window.addEventListener('pageshow',refresh);
    return ()=>{controller.abort();clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);};
  },[auth,busy]);

  async function save(event){
    event.preventDefault();
    const name=new FormData(event.currentTarget).get('name');
    setBusy(true);
    try {
      const response=await fetch('/api/account/name',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
      if(!response.ok) throw new Error();
      const result=await response.json();
      setUser({...user,name:result.name});
      setEditing(false);
    }catch{ask({title:'Не удалось сохранить имя',description:'Проверьте подключение и повторите попытку.',action:'Понятно',danger:true});}
    finally{setBusy(false);}
  }
  async function logout(){
    setBusy(true);
    const response=await fetch('/api/auth/logout',{method:'POST'}).catch(()=>null);
    if(response?.status===204){location.replace('/');return;}
    setBusy(false);
    ask({title:'Не удалось выйти',description:'Попробуйте ещё раз.',action:'Понятно',danger:true});
  }
  const orders=user?.orders || [];
  const visible=orders.filter(r=>archived(r)===history);
  const count=orders.filter(r=>!archived(r)).length;
  return <div className="account">
    <header><a className="brand" href="/"><Truck size={34} color="#ff9800"/><span><b>ИП</b><small>АРЕНДА СПЕЦТЕХНИКИ</small></span></a>
      <a className="account-back" href="/"><ArrowLeft size={17}/> На главную</a></header>
    <main>
      <div className="account-title"><h1>Личный кабинет</h1>
        {user && <a className="button button-orange" href="/#request-form"><Plus size={19}/>Новая заявка</a>}
      </div>
      {error && <p role="alert">{error}</p>}
      {!user && !auth && !error && <p role="status">Загружаем профиль…</p>}
      {user && <div className="account-layout">
        <aside>
          <div className="profile-cover"/>
          <Avatar name={user.name}/>
          {editing ? <form onSubmit={save}>
            <label>Имя в профиле<input autoFocus name="name" defaultValue={user.name} placeholder="Ваше имя" maxLength={60}/></label>
            <button disabled={busy}>Сохранить</button>
            <button type="button" disabled={busy} onClick={()=>setEditing(false)}>Отмена</button>
          </form> : <>
            <h2>{user.name || 'Мой профиль'}</h2>
            <button className="profile-edit" onClick={()=>setEditing(true)}><Pencil size={14}/>{user.name?'Изменить имя':'Добавить имя'}</button>
          </>}
          <div className="profile-number"><span>Телефон</span><strong>{formatPhone(user.phone)} <ShieldCheck size={17} aria-label="Подтверждён"/></strong></div>
          <button className="account-logout" disabled={busy} onClick={logout}><LogOut size={17}/> Выйти из аккаунта</button>
        </aside>
        <section aria-label="Мои заявки">
          <div className="order-tabs">{['Активные','История'].map((label,i)=>
            <button key={label} aria-pressed={history===!!i} onClick={()=>setHistory(!!i)}>{label}<span>{i?orders.length-count:count}</span></button>)}</div>
          {visible.length ? <>
            <p className="order-zone">Время по Нягани</p>
            {visible.map(r=><Order key={r.id} order={r}/>)}
          </> : <div className="order-empty">
            <CalendarDays size={36}/>
            <h2>{history?'История пока пуста':'Нет активных заявок'}</h2>
            <p>{history?'Здесь появятся завершённые и отменённые заявки.':'Выберите технику и удобное время для работы.'}</p>
            {!history && <a href="/#services">Выбрать технику <ArrowUpRight size={17}/></a>}
          </div>}
        </section>
      </div>}
    </main>
    {dialog}
    {auth && <AuthModal key={auth} mode={auth} onClose={()=>location.replace('/')} onChangeMode={setAuth} onAuthenticated={()=>setAuth(null)}/>}
  </div>;
}
