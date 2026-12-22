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

function Header({ onAuth, authenticated, onLogout }) {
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
        {authenticated
          ? <button type="button" className="auth-button" onClick={onLogout}>Выйти</button>
          : <>
              <button type="button" className="auth-button" onClick={() => { onAuth('login'); setOpen(false); }}><LogIn size={16} />Вход</button>
              <button type="button" className="auth-button auth-register" onClick={() => { onAuth('register'); setOpen(false); }}><UserPlus size={16} />Регистрация</button>
            </>}
      </nav>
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

function AuthModal({ mode, onClose, onChangeMode, onAuthenticated }) {
  const isRegister = mode === 'register';
  const [step, setStep] = useState('details');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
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
      onAuthenticated();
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
          ? (step === 'verify' ? (demoCode ? 'Тестовый режим. Код подтверждения — ' + demoCode : 'Введите код из SMS. Он действует 10 минут.') : 'Создайте аккаунт и подтвердите номер телефона.')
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
      <div className="hero-photo" id="equipment" />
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

function ServiceCard({ type, title, image, children, price, extra, unit = ' / час' }) {
  return (
    <article className="service-card">
      <img loading="lazy" decoding="async" className="service-image" src={image} alt={title} />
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
        <ServiceCard type="tractor" title="Трактор" image="/tractor.jpg" price="3 000 ₽" extra="Минимальный заказ — 2 часа" unit="/ час">
          <><ul className="job-list">{tractorJobs.map(job => <li key={job}><Check />{job}</li>)}</ul><p className="minimum">Минимальная стоимость заказа — 6 000 ₽</p></>
        </ServiceCard>
        <ServiceCard type="kamaz" title="КамАЗ" image="/kamaz.jpg" price="" unit="">
          <div className="kamaz-prices"><div><span>Доставка песка с карьера</span><b>2 000 ₽ <small>/ рейс</small></b></div><div><span>Вывоз строительного мусора</span><b>1 500 ₽ <small>/ час</small></b></div></div>
        </ServiceCard>
        <ServiceCard type="combo" title="Совместная работа" image="/combo.jpg" price="4 000 ₽" unit="/ час">
          <ul className="job-list combo-list"><li><Check />Трактор и КамАЗ работают вместе</li><li><Check />Совместное выполнение задач на объекте</li></ul>
        </ServiceCard>
      </div>
    </section>
  );
}

function RequestBar() {
  return <section className="request-bar" id="contact"><span className="request-icon"><Check /></span><h2>Оставьте заявку прямо сейчас</h2><i /><p>Мы свяжемся с вами, уточним задачу и согласуем удобное время выполнения работ.</p><a className="button button-orange" href="#request-form">Оставить заявку <ArrowRight size={19} /></a></section>;
}

function RequestForm({ authenticated, onAuth, onExpired }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setMessage('');
    setError('');
    setBusy(true);
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      const response = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ service: data.get('service'), date: data.get('date') || null, comment: data.get('comment') || '' })
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) onExpired();
      if (!response.ok) throw new Error(result.error || 'Не удалось сохранить заявку.');
      setMessage('Заявка сохранена в системе. Уведомления владельцу пока не подключены.');
      form.reset();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="contact" id="request-form">
      <div><span className="eyebrow">ЗАЯВКА НА ВЫЕЗД</span><h2>Расскажите о вашей задаче</h2><p>{authenticated ? 'Вы вошли в аккаунт. Укажите услугу и удобную дату.' : 'Войдите или зарегистрируйтесь, чтобы отправить заявку.'}</p></div>
      <div className="request-form-wrap">
        <fieldset className={`request-fieldset${authenticated ? '' : ' locked'}`} disabled={!authenticated}>
          <form className="request-form" onSubmit={submit}>
            <label>Услуга<select name="service" required defaultValue=""><option value="" disabled>Выберите услугу</option><option>Трактор</option><option>КамАЗ — доставка песка с карьера</option><option>КамАЗ — вывоз строительного мусора</option><option>Совместная работа — трактор и КамАЗ</option></select></label>
            <label>Желаемая дата<input type="date" name="date" /></label>
            <label className="comment">Комментарий<textarea name="comment" rows="3" maxLength="2000" placeholder="Опишите задачу" /></label>
            <button className="button button-orange" type="submit" disabled={busy}>{busy ? 'Отправляем…' : 'Отправить заявку'} <ArrowRight size={18} /></button>
            {message && <small className="form-success" role="status">{message}</small>}
            {error && <small className="auth-error" role="alert">{error}</small>}
          </form>
        </fieldset>
        {!authenticated && <div className="request-lock"><b>Для отправки нужен аккаунт.</b><div><button className="button button-orange" onClick={() => onAuth('login')}>Войти</button><button className="button button-outline" onClick={() => onAuth('register')}>Регистрация</button></div></div>}
      </div>
    </section>
  );
}

function Footer() {
  return <footer className="footer"><a className="brand" href="#top"><span className="brand-icon"><Truck size={32} /></span><span><b>ИП</b><small>АРЕНДА СПЕЦТЕХНИКИ</small></span></a><span>Работаем только в пределах Нягани</span></footer>;
}

export default function App() {
  const [authMode, setAuthMode] = useState(null);
  const [authenticated, setAuthenticated] = useState(false);
  useEffect(() => { fetch('/api/auth/me', { credentials: 'same-origin' }).then(response => setAuthenticated(response.ok)).catch(() => setAuthenticated(false)); }, []);
  async function logout() {
    const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => null);
    if (response?.status !== 204) return window.alert('Не удалось выйти. Попробуйте ещё раз.');
    setAuthenticated(false);
  }
  return <>
    <Header onAuth={setAuthMode} authenticated={authenticated} onLogout={logout} />
    <main><Hero /><Advantages /><Services /><RequestBar /><RequestForm onExpired={() => { setAuthenticated(false); setAuthMode('login'); }} authenticated={authenticated} onAuth={setAuthMode} /></main>
    <Footer />
    {authMode && <AuthModal key={authMode} mode={authMode} onClose={() => setAuthMode(null)} onChangeMode={setAuthMode} onAuthenticated={() => { setAuthenticated(true); setAuthMode(null); }} />}
  </>;
}
