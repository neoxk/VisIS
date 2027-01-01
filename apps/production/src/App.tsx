import { iconCustomer, iconList, iconProductCatalog, iconTasksOpen } from '@siemens/ix-icons/icons'
import type { MouseEvent } from 'react'
import { Link, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router'
import { FeedbackProvider } from './components/feedback'
import './components/ix'
import { setMyName, useMyName } from './components/me'
import { api, useProduction } from './data'
import { OrdersPage } from './pages/OrdersPage'
import { CustomersPage } from './pages/CustomersPage'
import { AddProductPage, EditLinePage, EditOrderPage, NewOrderPage } from './pages/NewOrderPage'
import { OrderPage } from './pages/OrderPage'
import { ProductsPage } from './pages/ProductsPage'
import { WorkPage } from './pages/WorkPage'

export function App() {
  return (
    <FeedbackProvider>
      <ix-application>
        <ix-application-header name="visis production"><Tools /></ix-application-header>
        <Menu />
        <div className="page">
          <Routes>
            <Route path="/" element={<OrdersPage />} />
            <Route path="/orders/new" element={<NewOrder />} />
            <Route path="/orders/:orderId" element={<OrderPage />} />
            <Route path="/orders/:orderId/add" element={<AddProductPage />} />
            <Route path="/orders/:orderId/edit" element={<EditOrderPage />} />
            <Route path="/orders/:orderId/lines/:lineId" element={<EditLinePage />} />
            <Route path="/customers" element={<CustomersPage />} />
            <Route path="/work" element={<WorkPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="*" element={<main className="sheet"><h1>Page not found</h1></main>} />
          </Routes>
        </div>
      </ix-application>
    </FeedbackProvider>
  )
}

const PAGES = [
  { to: '/', label: 'Orders', icon: iconList },
  { to: '/work', label: 'Work', icon: iconTasksOpen },
  { to: '/customers', label: 'Customers', icon: iconCustomer },
  { to: '/products', label: 'Products', icon: iconProductCatalog },
]

function Menu() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const go = (to: string) => (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return // a new tab or window
    e.preventDefault()
    navigate(to)
  }
  return (
    <ix-menu pinned startExpanded>
      {PAGES.map((p) => (
        <ix-menu-item key={p.to} label={p.label} icon={p.icon} href={p.to} onClick={go(p.to)}
          active={p.to === '/' ? pathname === '/' || pathname.startsWith('/orders') : pathname === p.to} />
      ))}
    </ix-menu>
  )
}

function Tools() {
  useProduction() // Undo depends on it
  const name = useMyName()
  const onList = useLocation().pathname === '/'
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const search = (q: string) => {
    if (!onList) return navigate(`/?q=${encodeURIComponent(q)}`)
    setParams((p) => { if (q) p.set('q', q); else p.delete('q'); return p }, { replace: true })
  }
  return (
    <div className="tools">
      <input id="find" type="search" placeholder="Find an order, customer or product" aria-label="Find" value={onList ? (params.get('q') ?? '') : ''} onChange={(e) => search(e.target.value)} />
      <input id="my-name" className="my-name" placeholder="Your name (optional)" aria-label="Your name, kept with what you record on this computer" title="Kept with what you record on this computer" value={name} onChange={(e) => setMyName(e.target.value)} />
      <button disabled={!api.canUndo()} onClick={() => api.undo()}>Undo</button>
      <Link to="/orders/new" className="button primary">New order</Link>
    </div>
  )
}

/** "Order again" on an open form starts a fresh one. */
const NewOrder = () => <NewOrderPage key={useLocation().search} />
