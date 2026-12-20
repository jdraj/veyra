import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/theme/global.css';
import { App } from './ui/shell/App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
