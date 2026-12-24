import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css' // first, so a look can replace the colour tokens
import { App } from './App'
import { Hints } from './ui/controls'

createRoot(document.getElementById('root')!).render(<StrictMode><App /><Hints /></StrictMode>)
