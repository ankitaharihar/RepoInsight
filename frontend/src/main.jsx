import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.jsx'

// Privacy-friendly visitor counts (no cookies). Turned on only when
// VITE_GOATCOUNTER_CODE is set, e.g. "repoinsight" for repoinsight.goatcounter.com.
const goatCounterCode = import.meta.env.VITE_GOATCOUNTER_CODE
if (goatCounterCode && /^[a-z0-9-]+$/i.test(goatCounterCode)) {
  const script = document.createElement('script')
  script.async = true
  script.src = 'https://gc.zgo.at/count.js'
  script.dataset.goatcounter = `https://${goatCounterCode}.goatcounter.com/count`
  document.head.appendChild(script)
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
