import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { TrendingUp } from 'lucide-react'
import { supabase } from '../../../lib/supabase'
import { useToast } from '../../../components/common/Toast'
import CenteredLoader from '../../../components/common/CenteredLoader'
import { STATUS_OPTIONS } from '../romaneios/RomaneioDetail'

const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const labelStatus = (status) => STATUS_OPTIONS.find(o => o.value === status)?.label || status

const oneToOne = (v) => (Array.isArray(v) ? v[0] : v)

// Custo unitário do item: o congelado na venda (romaneio_item_custos, migration
// 088) vence; sem ele, cai para o custo atual do produto.
const custoItem = (i) => oneToOne(i.romaneio_item_custos)?.custo_unitario ?? i.products?.custo

// Bruto = valor dos produtos vendidos − custo dos produtos.
// Líquido = bruto − custo de embalagem lançado aqui.
// Taxas cobradas à parte (separação, frete, motoboy...) ficam fora: repassam
// custo, e contá-las como lucro inflaria o relatório.
const calcLucro = (itens = [], custoEmbalagem = 0) => {
  const venda = itens.reduce((s, i) => s + (Number(i.valor_total) || 0), 0)
  const custo = itens.reduce((s, i) => s + (Number(i.quantidade) || 0) * (Number(custoItem(i)) || 0), 0)
  const bruto = venda - custo
  // Item de produto excluído antes da 088 não tem custo: o lucro sai maior que o real.
  const semCusto = itens.some(i => custoItem(i) == null)
  return { venda, custo, bruto, semCusto, liquido: bruto - (Number(custoEmbalagem) || 0) }
}

export default function LucroPorLink() {
  const toast = useToast()
  const [lots, setLots] = useState([])
  const [lotId, setLotId] = useState('')
  const [romaneios, setRomaneios] = useState([])
  const [embalagem, setEmbalagem] = useState({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Só links que têm romaneio (!inner), do mais novo para o mais antigo.
    supabase.from('lots').select('id, nome, romaneios!inner(id)').order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (error) console.error('Erro ao carregar links:', error)
        setLots(data || [])
        if (data?.length) setLotId(data[0].id)
        else setLoading(false)
      })
  }, [])

  useEffect(() => {
    if (!lotId) return
    setLoading(true)
    supabase
      .from('romaneios')
      .select(`id, numero_romaneio, status_pagamento, cliente_nome_snapshot, clients(nome),
        romaneio_items(quantidade, valor_total, products(custo), romaneio_item_custos(custo_unitario)),
        romaneio_custos(custo_embalagem)`)
      .eq('lot_id', lotId)
      .not('status_pagamento', 'in', '(cancelado,admin_purchase,fechado_insuficiente)')
      .order('numero_romaneio')
      .then(({ data, error }) => {
        if (error) {
          console.error('Erro ao carregar romaneios:', error)
          toast.error('Erro ao carregar romaneios do link')
        }
        setRomaneios(data || [])
        setEmbalagem(Object.fromEntries((data || []).map(r =>
          [r.id, oneToOne(r.romaneio_custos)?.custo_embalagem ?? ''])))
        setLoading(false)
      })
  }, [lotId])

  const salvarEmbalagem = async (romaneioId) => {
    const valor = Number(String(embalagem[romaneioId]).replace(',', '.')) || 0
    if (valor < 0) return toast.error('Custo não pode ser negativo')
    const { error } = await supabase.from('romaneio_custos')
      .upsert({ romaneio_id: romaneioId, custo_embalagem: valor, updated_at: new Date().toISOString() })
    if (error) toast.error('Erro ao salvar embalagem: ' + error.message)
  }

  const linhas = romaneios.map(r => ({ r, ...calcLucro(r.romaneio_items, String(embalagem[r.id]).replace(',', '.')) }))
  const tot = linhas.reduce((t, l) => ({
    venda: t.venda + l.venda, bruto: t.bruto + l.bruto, liquido: t.liquido + l.liquido,
    embalagem: t.embalagem + (l.bruto - l.liquido)
  }), { venda: 0, bruto: 0, liquido: 0, embalagem: 0 })

  return (
    <div className="lucro-page">
      <div className="page-header">
        <h1><TrendingUp size={24} /> Lucro por Link</h1>
      </div>

      <div className="toolbar">
        <div className="toolbar-left">
          <select className="form-select" value={lotId} onChange={e => setLotId(e.target.value)}>
            {lots.map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
          </select>
        </div>
      </div>

      <p className="text-muted" style={{ margin: "var(--spacing-md) 0" }}>
        Lucro bruto = produtos vendidos − custo dos produtos. Lucro líquido = bruto − embalagem.
        Digite o custo de embalagem de cada romaneio; salva ao sair do campo.
      </p>

      {loading ? <CenteredLoader /> : (
        <div className="card">
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Romaneio</th>
                  <th>Status</th>
                  <th className="text-right">Vendido</th>
                  <th className="text-right">Lucro bruto</th>
                  <th className="text-right">Embalagem (R$)</th>
                  <th className="text-right">Lucro líquido</th>
                </tr>
              </thead>
              <tbody>
                {linhas.length === 0 && (
                  <tr><td colSpan="7" className="text-center">Nenhum romaneio neste link</td></tr>
                )}
                {linhas.map(({ r, venda, bruto, liquido, semCusto }) => (
                  <tr key={r.id}>
                    <td>{r.clients?.nome || r.cliente_nome_snapshot || '—'}</td>
                    <td><Link to={`/admin/romaneios/${r.id}`}>{r.numero_romaneio || '—'}</Link></td>
                    <td>{labelStatus(r.status_pagamento)}</td>
                    <td className="text-right">{brl(venda)}</td>
                    <td className="text-right" style={{ whiteSpace: 'nowrap' }} title={semCusto ? 'Há itens de produtos excluídos, sem custo cadastrado: o lucro real é menor' : undefined}>
                      {brl(bruto)}{semCusto && <span style={{ color: 'var(--color-warning)' }}> ⚠</span>}
                    </td>
                    <td className="text-right">
                      <input
                        className="form-input"
                        style={{ width: 100, textAlign: 'right' }}
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        aria-label={`Custo de embalagem do romaneio ${r.numero_romaneio || ''}`}
                        value={embalagem[r.id]}
                        onChange={e => setEmbalagem({ ...embalagem, [r.id]: e.target.value })}
                        onBlur={() => salvarEmbalagem(r.id)}
                      />
                    </td>
                    <td className="text-right">
                      {/* cor no span: ClientLinks.css redefine .text-success global com display:flex */}
                      <span style={{ color: liquido < 0 ? 'var(--color-danger)' : 'var(--color-success)', fontWeight: 600 }}>{brl(liquido)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
              {linhas.length > 0 && (
                <tfoot>
                  <tr>
                    <th colSpan="3">Total do link</th>
                    <th className="text-right">{brl(tot.venda)}</th>
                    <th className="text-right">{brl(tot.bruto)}</th>
                    <th className="text-right">{brl(tot.embalagem)}</th>
                    <th className="text-right">{brl(tot.liquido)}</th>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
