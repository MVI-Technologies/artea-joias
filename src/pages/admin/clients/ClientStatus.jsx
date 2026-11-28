import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Search, Clock, DollarSign, Truck, CheckCircle2, ClipboardList, ChevronDown, ChevronRight } from 'lucide-react'
import { supabase } from '../../../lib/supabase'
import CenteredLoader from '../../../components/common/CenteredLoader'
import { STATUS_OPTIONS } from '../romaneios/RomaneioDetail'
import { calcRomaneioTotals } from '../../../utils/romaneioTotals'
import './ClientStatus.css'

// Ordem = prioridade: o ícone do cliente é o da situação mais pendente entre
// os romaneios dele. Status fora desta lista (cancelado, admin_purchase,
// fechado_insuficiente) não contam como compra.
const SITUACOES = [
  { key: 'aberto', label: 'Aguardando pagamento', icon: Clock, color: 'var(--color-warning)',
    status: ['aguardando_pagamento', 'aguardando', 'pendente', 'parcialmente_pago', 'pago_50_pct', 'pago_50_pct_s_frete'] },
  { key: 'pago', label: 'Pago', icon: DollarSign, color: 'var(--color-success)',
    status: ['pago', 'pago_frete_incluso', 'em_separacao'] },
  { key: 'despachado', label: 'Despachado', icon: Truck, color: 'var(--color-primary)', status: ['enviado'] },
  { key: 'concluido', label: 'Concluído', icon: CheckCircle2, color: 'var(--text-muted)', status: ['concluido'] }
]

const situacaoDe = (status) => SITUACOES.find(s => s.status.includes(status))
const labelStatus = (status) => STATUS_OPTIONS.find(o => o.value === status)?.label || status
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const data = (d) => d ? new Date(d).toLocaleDateString('pt-BR') : '—'

function SituacaoIcon({ situacao, size = 18 }) {
  if (!situacao) return null
  const Icon = situacao.icon
  return <Icon size={size} color={situacao.color} aria-label={situacao.label} title={situacao.label} />
}

export default function ClientStatus() {
  const [clientes, setClientes] = useState([])
  const [loading, setLoading] = useState(true)
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState('')
  const [aberto, setAberto] = useState(null)

  useEffect(() => {
    const load = async () => {
      const { data: rows, error } = await supabase
        .from('clients')
        .select(`id, nome, telefone,
          romaneios(id, numero_romaneio, status_pagamento, created_at, valor_produtos, quantidade_itens, total_itens,
            custo_motoboy, custo_digitacao, custo_operacional, valor_frete, desconto_credito, valor_pago,
            lots(nome, custo_motoboy, custo_digitacao, custo_operacional))`)
        .eq('role', 'cliente')
        .order('nome')
      if (error) console.error('Erro ao carregar situação dos clientes:', error)

      setClientes((rows || []).map(c => {
        const compras = (c.romaneios || [])
          .filter(r => situacaoDe(r.status_pagamento))
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        const situacao = SITUACOES.find(s => compras.some(r => s.status.includes(r.status_pagamento)))
        return { ...c, compras, situacao, ultimaCompra: compras[0]?.created_at }
      }))
      setLoading(false)
    }
    load()
  }, [])

  const lista = clientes.filter(c =>
    (!busca || c.nome?.toLowerCase().includes(busca.toLowerCase()) || c.telefone?.includes(busca)) &&
    (!filtro || c.situacao?.key === filtro)
  )

  return (
    <div className="client-status-page">
      <div className="page-header">
        <h1><ClipboardList size={24} /> Situação dos Clientes</h1>
      </div>

      <div className="toolbar">
        <div className="toolbar-left client-status-legend">
          {SITUACOES.map(s => (
            <button
              key={s.key}
              className={`btn btn-sm ${filtro === s.key ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setFiltro(filtro === s.key ? '' : s.key)}
            >
              <SituacaoIcon situacao={filtro === s.key ? { ...s, color: 'currentColor' } : s} size={14} /> {s.label}
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <div className="search-bar">
            <Search size={18} />
            <input type="text" placeholder="Buscar cliente..." value={busca} onChange={e => setBusca(e.target.value)} />
          </div>
        </div>
      </div>

      {loading ? <CenteredLoader /> : (
        <div className="card">
          {lista.length === 0 && <p className="text-center text-muted client-status-empty">Nenhum cliente encontrado</p>}
          {lista.map(c => (
            <div key={c.id} className="client-status-row">
              <button
                className="client-status-header"
                onClick={() => setAberto(aberto === c.id ? null : c.id)}
                disabled={!c.compras.length}
                aria-expanded={aberto === c.id}
              >
                <span className="client-status-chevron">
                  {c.compras.length > 0 && (aberto === c.id ? <ChevronDown size={16} /> : <ChevronRight size={16} />)}
                </span>
                <span className="client-status-name">{c.nome}</span>
                <span className="text-muted text-sm">{c.ultimaCompra ? `Última compra: ${data(c.ultimaCompra)}` : ''}</span>
                <span className="client-status-icon"><SituacaoIcon situacao={c.situacao} /></span>
              </button>

              {aberto === c.id && (
                <div className="client-status-cards">
                  {c.compras.map(r => {
                    const s = situacaoDe(r.status_pagamento)
                    const total = calcRomaneioTotals({ romaneio: r, lot: r.lots }).total
                    return (
                      <Link key={r.id} to={`/admin/romaneios/${r.id}`} className={`client-status-card situacao-${s.key}`}>
                        <div className="client-status-card-title">{r.lots?.nome || 'Link'}</div>
                        <div className="client-status-card-status">
                          <SituacaoIcon situacao={s} size={14} /> {labelStatus(r.status_pagamento)}
                        </div>
                        <div className="text-sm text-muted">Romaneio {r.numero_romaneio || '—'} · {data(r.created_at)}</div>
                        <div className="text-sm">Total {brl(total)}{Number(r.valor_pago) > 0 && ` · Pago ${brl(r.valor_pago)}`}</div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
