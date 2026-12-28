import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import { I18nProvider } from './utils/i18n'
import { initKodaTheme } from '../../../core/ui/theme'
import '../../../core/ui/themes.css'
import './styles/globals.css'

initKodaTheme();

// Disable native browser context menu (Back, Forward, Reload, Inspect Element) globally
if (typeof window !== 'undefined') {
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  }, { capture: true });
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  }, { capture: true });
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)
