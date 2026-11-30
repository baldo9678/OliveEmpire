import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

/** Interfaccia del motore legacy: invariata (M02 non modifica App.tsx né styles.css). */
export function bootLegacy(el: HTMLElement) {
  createRoot(el).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
