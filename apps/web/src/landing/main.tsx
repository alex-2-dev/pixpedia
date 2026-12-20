import { StrictMode } from 'react';
import { hydrateRoot, createRoot } from 'react-dom/client';
import { Landing } from './Landing';
import './fonts.css';
import './tokens.css';
import './landing.css';

const root = document.getElementById('landing') as HTMLElement;
const app = (
  <StrictMode>
    <Landing />
  </StrictMode>
);
// En ligne, la page est déjà rendue dans le HTML (scripts/prerender.mjs) ; en dev, elle est vide.
if (root.firstElementChild) hydrateRoot(root, app);
else createRoot(root).render(app);
