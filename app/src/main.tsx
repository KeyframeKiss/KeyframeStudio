import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FloatingTools } from './components/FloatingTools';
import { installLogging } from './lib/log';
import { installAppearance } from './lib/theme';
import './styles.css';

installLogging();
installAppearance(); // theme and accent before the first render: no flash
// the floating tools are the same page in their own small window (electron/tools.cjs)
const tools = new URLSearchParams(location.search).has('tools');
if (tools) document.documentElement.classList.add('tools-window');
else if (window.studioEx?.frameless) document.documentElement.classList.add('frameless');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {tools ? <FloatingTools /> : <App />}
  </StrictMode>,
);
