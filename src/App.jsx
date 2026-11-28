import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { ToastProvider } from './components/common/Toast'

// Layouts
import AdminLayout from './components/layout/AdminLayout'
import ClientLayout from './pages/client/ClientLayout' // Componente Novo

// Auth Pages
import Login from './pages/auth/Login'
import Register from './pages/auth/Register'
import ForgotPassword from './pages/auth/ForgotPassword'
import ResetPassword from './pages/auth/ResetPassword'
import ForgotPasswordLegacy from './pages/auth/ForgotPasswordLegacy'
import CompleteEmail from './pages/auth/CompleteEmail'

// Admin Pages
import Dashboard from './pages/admin/Dashboard'
import ProductList from './pages/admin/products/ProductList'
import CategoryList from './pages/admin/products/CategoryList'
import CollectionList from './pages/admin/products/CollectionList'
import LotList from './pages/admin/lots/LotList'
import LotDetail from './pages/admin/lots/LotDetail'
import LotForm from './pages/admin/lots/LotForm'
import ClientList from './pages/admin/clients/ClientList'
import ClientForm from './pages/admin/clients/ClientForm'
import ClientStatus from './pages/admin/clients/ClientStatus'
import OrderList from './pages/admin/orders/OrderList'
import RomaneioList from './pages/admin/romaneios/RomaneioList'
import RomaneioDetail from './pages/admin/romaneios/RomaneioDetail'
import SeparacaoList from './pages/admin/separacao/SeparacaoList'
import Reports from './pages/admin/reports/Reports'
import ImportClients from './pages/admin/import/ImportClients'
import Settings from './pages/admin/settings/Settings'
import WhatsApp from './pages/admin/whatsapp/WhatsApp'
import Marketing from './pages/admin/marketing/Marketing'
import Financeiro from './pages/admin/financeiro/Financeiro'
import LucroPorLink from './pages/admin/financeiro/LucroPorLink'
import UserList from './pages/admin/users/UserList'

// Client Pages (Nova Estrutura)
import ClientLinks from './pages/client/ClientLinks'
import Cart from './pages/client/Cart'
import OrderHistory from './pages/client/OrderHistory'
import MyData from './pages/client/MyData'
import ClientRomaneioDetail from './pages/client/RomaneioDetail'
// Legacy imports mantidos caso precise referenciar, mas rotas apontarão para novos
import Catalog from './pages/client/Catalog'
import CenteredLoader from './components/common/CenteredLoader'

import './styles/index.css'

// Protected Route Component
function ProtectedRoute({ children, requireAdmin = false }) {
  const { user, isAdmin, loading, client, needsEmailMigration } = useAuth()

  if (loading) {
    return <CenteredLoader fullHeight />
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  if (requireAdmin && !isAdmin) {
    return <Navigate to="/app" replace />
  }

  // Se for cliente não aprovado
  if (!requireAdmin && client && !client.approved) {
    return (
      <div className="loading-overlay" style={{ flexDirection: 'column', gap: 16 }}>
        <h2>Cadastro Pendente</h2>
        <p>Seu cadastro ainda está aguardando aprovação.</p>
        <p>Entre em contato com a administração.</p>
        <button onClick={() => window.location.reload()} className="btn btn-outline">
            Verificar Status
        </button>
      </div>
    )
  }

  // Cliente legado autenticado por telefone, ainda sem e-mail cadastrado:
  // bloqueia qualquer rota do cliente (mesmo por URL direta) até o e-mail
  // ser cadastrado em /completar-cadastro.
  if (!requireAdmin && needsEmailMigration) {
    return <Navigate to="/completar-cadastro" replace />
  }

  return children
}

function AppRoutes() {
  const { isAdmin, user, loading } = useAuth()

  return (
    <Routes>
      {/* Auth Routes */}
      <Route path="/login" element={<Login />} />
      <Route path="/cadastro" element={<Register />} />
      <Route path="/esqueci-senha" element={<ForgotPassword />} />
      <Route path="/redefinir-senha" element={<ResetPassword />} />
      <Route path="/recuperar-legado" element={<ForgotPasswordLegacy />} />
      <Route path="/completar-cadastro" element={<CompleteEmail />} />

      {/* Admin Routes */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute requireAdmin>
            <AdminLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        
        {/* Produtos */}
        <Route path="produtos" element={<ProductList />} />
        <Route path="produtos/estoque" element={<ProductList />} />
        <Route path="produtos/categorias" element={<CategoryList />} />
        <Route path="produtos/colecoes" element={<CollectionList />} />
        
        {/* Lotes/Grupo de Compras */}
        <Route path="lotes" element={<LotList />} />
        <Route path="lotes/novo" element={<LotForm />} />
        <Route path="lotes/:id" element={<LotDetail />} />
        <Route path="lotes/:id/editar" element={<LotForm />} />
        <Route path="lotes/:id/separacao" element={<LotDetail defaultTab="separacao" />} />
        <Route path="lotes/:id/romaneios" element={<LotDetail defaultTab="romaneios" />} />
        
        {/* Gestão */}
        <Route path="marketing" element={<Marketing />} />
        <Route path="clientes" element={<ClientList />} />
        <Route path="clientes/situacao" element={<ClientStatus />} />
        <Route path="clientes/novo" element={<ClientForm />} />
        <Route path="clientes/:id" element={<ClientForm />} />
        <Route path="clientes/importar" element={<ImportClients />} />
        <Route path="pedidos" element={<OrderList />} />
        <Route path="compras" element={<OrderList />} />
        <Route path="romaneios" element={<RomaneioList />} />
        <Route path="romaneios/:id" element={<RomaneioDetail />} />
        <Route path="separacao" element={<SeparacaoList />} />
        <Route path="relatorios" element={<Reports />} />
        <Route path="configuracoes" element={<Settings />} />
        <Route path="financeiro" element={<Financeiro />} />
        <Route path="financeiro/lucro" element={<LucroPorLink />} />
        <Route path="usuarios" element={<UserList />} />
        <Route path="whatsapp" element={<WhatsApp />} />
        
        <Route path="*" element={<Dashboard />} />
      </Route>

      {/* ROTA DO CLIENTE (NOVA) */}
      <Route
        path="/app"
        element={
          <ProtectedRoute>
            <ClientLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<ClientLinks />} /> {/* Home do cliente = Lista de Links */}
        <Route path="carrinho" element={<Cart />} />
        <Route path="historico" element={<OrderHistory />} />
        <Route path="romaneio/:romaneioId" element={<ClientRomaneioDetail />} />
        <Route path="perfil" element={<MyData />} />
        {/* Rota legado de catalogo caso algum link antigo exista, redirecionar ou manter */}
        <Route path="catalogo/:linkUrl" element={<Catalog />} /> 
      </Route>

      {/* Legado /cliente redireciona para /app */}
      <Route path="/cliente/*" element={<Navigate to="/app" replace />} />

      {/* Rota Pública de Catálogo (Login se necessário) */}
      <Route path="/catalogo/:linkUrl" element={<Login />} />

      {/* Root Redirect */}
      <Route path="/" element={
        loading ? (
          <CenteredLoader fullHeight />
        ) : user ? (
          isAdmin ? <Navigate to="/admin" replace /> : <Navigate to="/app" replace />
        ) : (
          <Navigate to="/login" replace />
        )
      } />
      
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <AppRoutes />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
