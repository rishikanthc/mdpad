import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import './lib/editor/editor.css';

const target = document.getElementById('app')!;
target.replaceChildren();
mount(App, { target });
