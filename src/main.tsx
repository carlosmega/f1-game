import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { preloadTrackCarModels } from './shared/models/RB22CarModel';
import './styles/index.css';

// Kick off the car model downloads before React mounts anything (see preloadTrackCarModels).
preloadTrackCarModels();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
