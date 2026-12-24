import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css' // first, so a look can replace the colour tokens
import { App } from './App'
import { Hints } from './ui/controls'
import { settleIn } from './desktop'

settleIn()

createRoot(document.getElementById('root')!).render(<StrictMode><App /><Hints /></StrictMode>)
