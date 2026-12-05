import { createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '../ui/App.tsx';

const root = document.querySelector('#root');

if (root === null) {
  throw new Error('index.html must contain an element with the id "root".');
}

createRoot(root).render(createElement(StrictMode, null, createElement(App)));
