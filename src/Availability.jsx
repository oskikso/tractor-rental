import React, { useEffect, useState } from 'react';

const clock = h => String(h).padStart(2,'0')+':00';
export default function Availability({service,paused}) {
  const [slots,setSlots] = useState(null);
  const [day,setDay] = useState('');
  const [start,setStart] = useState('');
  const [length,setLength] = useState('');
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    if (!service || paused) return;
    let active = true;
    async function refresh() {
      try {
        const response = await fetch('/api/availability');
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (active) { setSlots(data); setFailed(false); }
      } catch { if (active) setFailed(true); }
    }
    refresh();
    const timer = setInterval(refresh,20000);
    window.addEventListener('focus',refresh);
    return ()=>{ active=false; clearInterval(timer); window.removeEventListener('focus',refresh); };
  },[service,paused]);

  if (!service) return <small className="comment">Выберите услугу, чтобы увидеть свободные даты.</small>;
  const minimum = service==='Трактор' ? 2 : 1;
  const combo = service.startsWith('Совместная');
  const machine = service.startsWith('КамАЗ') ? 'kamaz' : 'tractor';
  const trucks = new Set(slots?.filter(s=>s.machine==='kamaz').map(s=>s.day+s.hour));
  const days = {};
  for (const slot of slots || []) {
    if (slot.machine!==machine || (combo && !trucks.has(slot.day+slot.hour))) continue;
    (days[slot.day] ??= []).push(slot.hour);
  }
  function starts(date) {
    return (days[date] || []).filter(h=>minimum===1 || days[date].includes(h+1));
  }
  const dates = Object.keys(days).filter(d=>starts(d).length);
  const date = dates.includes(day) ? day : '';
  const hours = starts(date);
  const time = hours.map(clock).includes(start) ? start : '';
  const durations = [];
  if (time) {
    const first = Number(time.slice(0,2));
    for (let h=first;days[date].includes(h);h++) if (h-first+1>=minimum) durations.push(h-first+1);
  }
  const duration = durations.includes(+length) ? length : '';
  return <>
    <label>Дата выезда<select name="date" required value={date} onChange={e=>{setDay(e.target.value);setStart('');setLength('');}}>
      <option value="" disabled>{!slots ? 'Загрузка…' : dates.length ? 'Выберите дату' : 'Нет свободных дат'}</option>
      {dates.map(d=><option key={d} value={d}>{new Date(d+'T12:00Z').toLocaleDateString('ru-RU',{timeZone:'UTC',weekday:'short',day:'numeric',month:'long',year:'numeric'})}</option>)}
    </select></label>
    <label>Начало по Нягани<select name="time" required value={time} onChange={e=>{setStart(e.target.value);setLength('');}}>
      <option value="" disabled>Выберите время</option>
      {hours.map(h=><option key={h}>{clock(h)}</option>)}
    </select></label>
    <label className="comment">Продолжительность<select name="duration" required value={duration} onChange={e=>setLength(e.target.value)}>
      <option value="" disabled>От {minimum} ч</option>
      {durations.map(n=><option key={n} value={n}>{n} ч · до {clock(Number(time.slice(0,2))+n)}</option>)}
    </select></label>
    {failed ? <small role="alert" className="comment">Не удалось обновить расписание. Повторяем запрос…</small> :
      slots && !dates.length && <small className="comment" role="status">{combo ? 'Нет общих свободных часов для обеих машин.' : 'На эту услугу пока нет свободного времени.'}</small>}
  </>;
}
