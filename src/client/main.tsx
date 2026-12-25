/** 画面の入口。書き出したページの中で動く */
import { render } from 'preact';

import { App } from './app.tsx';

const root = document.querySelector('#app');
if (root !== null) render(<App />, root);
