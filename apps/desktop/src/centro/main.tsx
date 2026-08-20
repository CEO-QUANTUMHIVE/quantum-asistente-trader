import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CentroControl } from './CentroControl';
import '../styles/base.css';
import './centro.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CentroControl />
  </StrictMode>,
);
