import Avatar from './Avatar.jsx';
import Availability from './Availability.jsx';
import { formatPhone } from './phone.js';
import React, { useEffect, useState } from 'react';
import { ArrowRight, Check, Clock3, Handshake, HardHat, LogIn, Menu, Phone, Send, Truck, UserPlus, X } from 'lucide-react';

const tractorJobs = [
  'Расчистка снега',
  'Очистка парковок',
  'Уборка снега во дворах и возле предприятий',
  'Земляные работы и планировка участков',
  'Уборка территорий',
  'Другие работы по запросу'
];

const features = [
  { icon: HardHat, title: 'С водителями', text: 'Опытные операторы' },
  { icon: Check, title: 'Фиксированные тарифы', text: 'Прозрачные и понятные цены' },
  { icon: Clock3, title: 'Почасовая оплата', text: 'Оплата за фактическое время работы' },
  { icon: Handshake, title: 'По предварительной заявке', text: 'Согласуем детали и время работ' }
];

function Header({ onAuth, authenticated, name }) {
  const [open, setOpen] = useState(false);
  const links = [['Главная', '#top'], ['Услуги', '#services'], ['Контакты', '#contact']];
  return (
    <header className="header">
      <a className="brand" href="#top">
        <span className="brand-icon"><Truck size={36} /></span>
        <span><b>ИП</b><small>АРЕНДА СПЕЦТЕХНИКИ</small></span>
      </a>
      <span className="header-divider" />
      <button className="menu-toggle" onClick={() => setOpen(!open)} aria-label="Открыть меню">{open ? <X /> : <Menu />}</button>
      <nav className={open ? 'nav open' : 'nav'}>
        {links.map(([name, href], index) => <a className={index === 0 ? 'active' : ''} key={name} href={href} onClick={() => setOpen(false)}>{name}</a>)}
        <span className="phone"><Phone size={17} /><span>Номер телефона не указан</span></span>
        <a className="nav-cta" href="#contact"><Send size={17} />Оставить заявку</a>
        {!authenticated && <>
              <button type="button" className="auth-button" onClick={() => { onAuth('login'); setOpen(false); }}><LogIn size={16} />Вход</button>
              <button type="button" className="auth-button auth-register" onClick={() => { onAuth('register'); setOpen(false); }}><UserPlus size={16} />Регистрация</button>
            </>}
      </nav>
      {authenticated && <a className="profile-link" href="/account" aria-label="Личный кабинет" title="Личный кабинет"><Avatar name={name}/></a>}
    </header>
  );
}

function PhoneInput({ value, onChange }) {
  function update(event) {
    const input = event.currentTarget;
    const raw = input.value;
    const end = input.selectionStart;
    if (end < 2 && raw.endsWith(value.slice(2)) && value.length > 2 && raw.length < value.length) {
      input.value = value;
      input.setSelectionRange(2, 2);
      return;
    }
    const formatted = formatPhone(raw);
    let caret = formatPhone(raw.slice(0, end)).length;
    // Keep the caret on the intended side when deleting a separator.
    if (formatted === value && raw.length < value.length && value[end] === '-') {
      caret = end + Number(event.nativeEvent.inputType === 'deleteContentForward');
    }
    input.value = formatted;
    input.setSelectionRange(caret, caret);
    onChange(formatted);
  }

  return <label>Номер телефона<input type="tel" name="phone" inputMode="tel"
    autoComplete="tel" placeholder="+7-800-555-35-35" value={value}
    onChange={update} required pattern="[+]7-[0-9]{3}-[0-9]{3}-[0-9]{2}-[0-9]{2}"
    title="Введите полный номер в формате +7-800-555-35-35" /></label>;
}

export function AuthModal({ mode, onClose, onChangeMode, onAuthenticated }) {
  const isRegister = mode === 'register';
  const [step, setStep] = useState('details');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const token = React.useRef("");
  const [attempt,setAttempt] = useState(0);
  const [demoCode, setDemoCode] = useState('');
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const handleKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  async function submit(event, resend = false) {
    event.preventDefault();
    setError('');
    if (isRegister && step === 'details' && password !== repeat) {
      setError('Пароли не совпадают.');
      return;
    }
    setBusy(true);
    try {
      const starting = step === 'details' || resend;
      const endpoint = isRegister
        ? (starting ? '/api/auth/register/start' : '/api/auth/register/verify')
        : '/api/auth/login';
      const payload = isRegister
        ? (starting ? { phone, password } : { phone, code })
        : { phone, password };
      if (isRegister && starting) {
        payload.captcha = token.current;
        payload.website = document.querySelector('.auth-modal [name=website]')?.value;
        setAttempt(n=>n+1);
      }
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Сервис входа недоступен. Попробуйте позже.');
      if (isRegister && starting) {
        setSeconds(60);
        setCode('');
        setDemoCode(result.demoCode || '');
        setStep('verify');
        return;
      }
      if (!result.authenticated) throw new Error('Не удалось подтвердить вход.');
      onAuthenticated(result);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="modal-close" onClick={onClose} aria-label="Закрыть окно"><X size={20} /></button>
        <span className="eyebrow">ЛИЧНЫЙ КАБИНЕТ</span>
        <h2 id="auth-title">{isRegister ? (step === 'verify' ? 'Подтверждение телефона' : 'Регистрация') : 'Вход'}</h2>
        <p>{isRegister
          ? (step === 'verify' ? (demoCode ? 'Тестовый режим. Код подтверждения — ' + demoCode : 'Введите код из SMS. Он действует 5 минут.') : 'Создайте аккаунт и подтвердите номер телефона.')
          : 'Введите номер телефона и пароль.'}</p>
        <form onSubmit={submit}>
          {step === 'verify'
            ? <>
                <label>Номер телефона<input type="tel" name="phone" value={phone} readOnly /></label>
                <label>Код подтверждения<input pattern="[0-9]{6}" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} placeholder="6 цифр" required /></label>
              </>
            : <>
                <PhoneInput value={phone} onChange={setPhone} />
                {isRegister
                  ? <>
                      <label>Придумайте пароль<input type="password" name="password" autoComplete="new-password" minLength="10" placeholder="Не менее 10 символов" value={password} onChange={event => setPassword(event.target.value)} required /></label>
                      <label>Повторите пароль<input type="password" name="repeat" autoComplete="new-password" minLength="10" placeholder="Повторите пароль" value={repeat} onChange={event => setRepeat(event.target.value)} required /></label>
                    </>
                  : <label>Пароль<input type="password" name="password" autoComplete="current-password" placeholder="Введите пароль" value={password} onChange={event => setPassword(event.target.value)} required /></label>}
              </>}
          {isRegister && (step === "details" || !seconds) && <SpamCheck key={attempt} token={token} />}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="button button-orange modal-submit" type="submit" disabled={busy}>
            {busy ? 'Подождите…' : isRegister ? (step === 'verify' ? 'Подтвердить номер' : 'Продолжить') : 'Войти'} <span>→</span>
          </button>
        </form>
        {isRegister && step === 'verify' && <div className="auth-switch">
          <button type="button" disabled={busy || seconds > 0} onClick={event => submit(event, true)}>
            {seconds ? 'Повторить через ' + seconds + ' с' : 'Получить новый код'}
          </button> · <button type="button" disabled={busy} onClick={() => { setError(''); setStep('details'); }}>Изменить номер</button>
        </div>}
        {isRegister && step === 'details' && <div className="auth-switch">Уже есть аккаунт? <button type="button" onClick={() => onChangeMode('login')}>Войти</button></div>}
        {!isRegister && <div className="auth-switch">Нет аккаунта? <button type="button" onClick={() => onChangeMode('register')}>Регистрация</button></div>}
      </section>
    </div>
  );
}

function Hero() {
  return (
    <section className="hero" id="top">
      <picture className="hero-photo" id="equipment">
        <source media="(max-width: 760px)" srcSet="/mobile-600.avif 600w, /mobile-880.avif 880w" sizes="max(600px, 100vw)" />
        <img src="/hero-1056.avif" srcSet="/hero-1056.avif 1056w, /hero-1440.avif 1440w, /hero-1920.avif 1920w"
          sizes="(max-width: 1100px) 1020px, max(1020px, 66vw)" fetchpriority="high" alt="" />
      </picture>
      <div className="hero-content">
        <h1>Аренда спецтехники<br />в <em>Нягани</em></h1>
        <p>Трактор и КамАЗ с водителями. Убираем снег, выполняем земляные работы, доставляем песок и вывозим строительный мусор.</p>
        <div className="hero-actions"><a className="button button-orange" href="#contact">Оставить заявку <ArrowRight size={21} /></a></div>
      </div>
    </section>
  );
}

function Advantages() {
  return <section className="advantages" id="advantages">{features.map(({ icon: Icon, title, text }) =>
    <article className="advantage" key={title}><Icon size={39} /><div><b>{title}</b><small>{text}</small></div></article>)}</section>;
}

function ServiceCard({ type, title, children, price, extra, unit = ' / час' }) {
  return (
    <article className="service-card">
      <img loading="lazy" decoding="async" className="service-image"
        src={`/${type}-512.avif`}
        srcSet={`/${type}-512.avif 512w, /${type}-720.avif 720w, /${type}-880.avif 880w`}
        sizes={`(max-width: 760px) calc(100vw - 30px), ${type === "tractor" ? "35vw" : "30vw"}`}
        alt={title} />
      <div className="card-content">
        <div className="service-title"><h3>{title}</h3><span className="service-icon">{type === 'tractor' ? <Truck /> : type === 'kamaz' ? <Truck /> : <Handshake />}</span></div>
        <div className="service-details">{children}<aside className="price-box">{extra && <small>{extra}</small>}<strong>{price}</strong>{unit && <small className="unit">{unit}</small>}</aside></div>
      </div>
    </article>
  );
}

function Services() {
  return (
    <section className="services" id="services">
      <div className="section-title" id="prices"><h2>Наши услуги и цены</h2><span /></div>
      <div className="service-grid">
        <ServiceCard type="tractor" title="Трактор" price="3 000 ₽" extra="Минимальный заказ — 2 часа" unit="/ час">
          <><ul className="job-list">{tractorJobs.map(job => <li key={job}><Check />{job}</li>)}</ul><p className="minimum">Минимальная стоимость заказа — 6 000 ₽</p></>
        </ServiceCard>
        <ServiceCard type="kamaz" title="КамАЗ" price="" unit="">
          <div className="kamaz-prices"><div><span>Доставка песка с карьера</span><b>2 000 ₽ <small>/ рейс</small></b></div><div><span>Вывоз строительного мусора</span><b>1 500 ₽ <small>/ час</small></b></div></div>
        </ServiceCard>
        <ServiceCard type="combo" title="Совместная работа" price="4 000 ₽" unit="/ час">
          <ul className="job-list combo-list"><li><Check />Трактор и КамАЗ работают вместе</li><li><Check />Совместное выполнение задач на объекте</li></ul>
        </ServiceCard>
      </div>
    </section>
  );
}

function RequestBar() {
  return <section className="request-bar" id="contact"><span className="request-icon"><Check /></span><h2>Оставьте заявку прямо сейчас</h2><i /><p>Мы свяжемся с вами, уточним задачу и согласуем удобное время выполнения работ.</p><a className="button button-orange" href="#request-form">Оставить заявку <ArrowRight size={19} /></a></section>;
}

let captchaScript;
function SpamCheck({ token }) {
  const box = React.useRef(null);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    let disposed = false, widget;
    async function init() {
      const config = await (await fetch('/api/captcha')).json();
      if (disposed || config.demo) return;
      if (!config.sitekey) throw new Error();
      captchaScript ??= new Promise((resolve,reject)=>{
        const script = document.createElement('script');
        window.onRentalCaptchaReady = resolve;
        script.src = 'https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload&onload=onRentalCaptchaReady';
        script.onerror = () => { captchaScript = null; reject(new Error()); };
        document.head.append(script);
      });
      await captchaScript;
      if (!disposed) widget = window.smartCaptcha.render(box.current,{
        sitekey: config.sitekey, hl:'ru', callback: value => { token.current = value; }
      });
    }
    init().catch(()=>{ if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      token.current = '';
      if (widget !== undefined) window.smartCaptcha.destroy(widget);
    };
  },[token]);
  return <>
    <input className="website-field" name="website" tabIndex={-1} aria-hidden="true" autoComplete="off" />
    <div className="comment captcha-box" ref={box}>{failed && 'Проверка от спама недоступна. Обновите страницу.'}</div>
  </>;
}

function RequestForm({ authenticated, onAuth, onExpired }) {
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [error,setError] = useState('');
  const [phone,setPhone] = useState('');
  const [service,setService] = useState('');
  const [pending,setPending] = useState(null);
  const [seconds,setSeconds] = useState(0);
  const [attempt,setAttempt] = useState(0);
  const token = React.useRef('');
  const form = React.useRef(null);
  useEffect(()=>{
    if (!seconds) return;
    const timer = setTimeout(()=>setSeconds(seconds-1),1000);
    return ()=>clearTimeout(timer);
  },[seconds]);

  async function submit(event,resend=false) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setMessage('');
    setBusy(true);
    const fields = Object.fromEntries(new FormData(form.current));
    const starting = !authenticated && (!pending || resend);
    const order = pending?.order || fields;
    const path = authenticated ? '' : starting ? '/guest/start' : '/guest/verify';
    try {
      const response = await fetch('/api/requests'+path,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...order,code:fields.code,captcha:token.current,website:fields.website || order.website})
      });
      if (response.status===409) setPending(null);
      if (response.status===401) { onExpired(); return; }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Попробуйте позже.');
      if (starting) {
        setPending({order,demoCode:result.demoCode});
        setSeconds(60);
      } else {
        setMessage('Заявка №'+result.requestId+' принята. Дождитесь звонка менеджера для подтверждения выезда.');
        form.current.reset();
        setService('');
        setPhone('');
        setPending(null);
        setSeconds(0);
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); if (starting) setAttempt(n=>n+1); }
  }

  return <section className="contact" id="request-form">
    <div><span className="eyebrow">ЗАЯВКА НА ВЫЕЗД</span>
      <h2>{pending ? 'Подтвердите номер' : 'Расскажите о вашей задаче'}</h2>
      <p>{authenticated ? 'Вы вошли в аккаунт. Повторный код не нужен.' :
        pending ? 'Код для '+phone+' действует 5 минут.' : 'Можно без регистрации. Подтвердите номер кодом из SMS.'}</p>
      {!authenticated && !pending && <button className="button button-outline" onClick={()=>onAuth('login')}>Войти в аккаунт</button>}
    </div>
    <div className="request-form-wrap">
      <form className="request-form" ref={form} onSubmit={submit}>
        <fieldset className="order-fields" disabled={busy || !!pending} hidden={!!pending}>
          <label>Услуга<select name="service" required value={service} onChange={e=>setService(e.target.value)}><option value="" disabled>Выберите услугу</option><option>Трактор</option><option>КамАЗ — доставка песка с карьера</option><option>КамАЗ — вывоз строительного мусора</option><option>Совместная работа — трактор и КамАЗ</option></select></label>
          {!authenticated && <PhoneInput value={phone} onChange={setPhone} />}
          <label className="comment">Адрес в Нягани<input name="address" required minLength={5} maxLength={250} placeholder="Улица, дом или ориентир" /></label>
          <Availability key={service} service={service} paused={!!pending} />
          <label className="comment">Комментарий<textarea name="comment" rows="3" maxLength="2000" placeholder="Опишите задачу" /></label>
        </fieldset>
        {pending && <>
          <div className="comment">{pending.order.service} · {pending.order.address} · {pending.order.date} {pending.order.time} · {pending.order.duration} ч</div>
          <label className="comment">{pending.demoCode ? 'Демо-код — '+pending.demoCode : 'Код из SMS'}
            <input key={attempt} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required autoFocus />
          </label>
        </>}
        {!authenticated && (!pending || !seconds) && <SpamCheck key={attempt} token={token} />}
        <button className="button button-orange comment" disabled={busy || (!pending && seconds>0)}>
          {busy ? 'Подождите…' : authenticated ? 'Отправить заявку' : pending ? 'Подтвердить и отправить' : seconds ? 'Получить код через '+seconds+' с' : 'Получить код'} <Send size={17} />
        </button>
        {pending && <>
          <button type="button" className="button button-outline" disabled={busy || seconds>0} onClick={e=>submit(e,true)}>{seconds ? 'Повтор через '+seconds+' с' : 'Новый код'}</button>
          <button type="button" className="button button-outline" disabled={busy} onClick={()=>{setPending(null);setError('');}}>Изменить заявку</button>
        </>}
        {message && <small className="form-success comment" role="status">{message}</small>}
        {error && <small className="auth-error comment" role="alert">{error}</small>}
      </form>
    </div>
  </section>;
}

function Footer() {
  return <footer className="footer"><a className="brand" href="#top"><span className="brand-icon"><Truck size={32} /></span><span><b>ИП</b><small>АРЕНДА СПЕЦТЕХНИКИ</small></span></a><span>Работаем только в пределах Нягани</span><a href="/admin">Для сотрудников</a></footer>;
}

export default function App() {
  const [authMode, setAuthMode] = useState(null);
  const [profile,setProfile] = useState(null);
  const authenticated=!!profile;
  useEffect(()=>{
    const controller=new AbortController();
    function refresh(){
      fetch('/api/auth/me',{signal:controller.signal}).then(r=>r.ok?r.json():null).then(setProfile).catch(()=>{});
    }
    refresh();
    window.addEventListener('pageshow',refresh);
    return ()=>{controller.abort();window.removeEventListener('pageshow',refresh);};
  },[]);
  return <>
    <Header onAuth={setAuthMode} authenticated={authenticated} name={profile?.name} />
    <main><Hero /><Advantages /><Services /><RequestBar /><RequestForm key={String(authenticated)} onExpired={() => { setProfile(null); setAuthMode('login'); }} authenticated={authenticated} onAuth={setAuthMode} /></main>
    <Footer />
    {authMode && <AuthModal key={authMode} mode={authMode} onClose={() => setAuthMode(null)} onChangeMode={setAuthMode} onAuthenticated={result => { setProfile(result); setAuthMode(null); }} />}
  </>;
}
