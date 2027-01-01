import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import '@fontsource-variable/ibm-plex-sans/wdth.css'
import '@siemens/ix/dist/siemens-ix/siemens-ix-foundation.css'
import '@siemens/ix/dist/siemens-ix/theme/community-light.css'
import { App } from './App'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><App /></BrowserRouter>
  </StrictMode>,
)
