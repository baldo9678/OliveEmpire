import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '../routes/router';
import '../ui/tokens.css';
import '../ui/riviera.css';
import { Routes } from './routes';
import { SessionProvider } from './session';

/** Interfaccia del motore 3.5.22 (M02): shell unica, route da Navigation.json, componenti del Design System. */
export function boot(el: HTMLElement) {
  createRoot(el).render(
    <StrictMode>
      <RouterProvider>
        <SessionProvider>
          <Routes />
        </SessionProvider>
      </RouterProvider>
    </StrictMode>,
  );
}
