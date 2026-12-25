import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import './lib/editor/editor.css';

mount(App, { target: document.getElementById('app')! });
