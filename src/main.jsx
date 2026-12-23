import React from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

const root = document.getElementById('root');
const page = <React.StrictMode><App /></React.StrictMode>;
if (/^\/admin\/?$/.test(location.pathname)) {
  document.title = 'Диспетчерская · Нягань';
  root.replaceChildren();
  import('./Admin.jsx').then(({default:Admin})=>createRoot(root).render(<Admin />));
} else if (/^\/account\/?$/.test(location.pathname)) {
  document.title='Личный кабинет · Аренда спецтехники';
  root.replaceChildren();
  import('./Account.jsx').then(({default:Account})=>createRoot(root).render(<Account />));
} else if (root.hasChildNodes()) hydrateRoot(root, page);
else createRoot(root).render(page);
