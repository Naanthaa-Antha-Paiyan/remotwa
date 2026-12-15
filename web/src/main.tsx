import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { applyTheme, getTheme } from './theme';
import { client } from './store';
import { startDesktopBridge } from './desktopBridge';
import { autoHideScrollbars } from './autoHideScrollbars';

applyTheme(getTheme());
startDesktopBridge(client);
autoHideScrollbars();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
