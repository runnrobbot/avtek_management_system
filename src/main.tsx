import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { startTranslation } from '@/i18n/lang'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
startTranslation()
