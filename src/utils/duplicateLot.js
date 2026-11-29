import { supabase } from '../lib/supabase'

// Campos que pertencem à vida do grupo original, não à sua configuração.
const LOTE_NAO_COPIAR = ['id', 'created_at', 'updated_at', 'quantidade_atual', 'data_inicio',
  'data_fim', 'ultimo_check_automatico', 'status', 'link_compra', 'nome']
// preco é coluna GENERATED (custo × margem): não aceita valor no insert.
// category/categoria vêm de joins da tela, não são colunas.
const PRODUTO_NAO_COPIAR = ['id', 'updated_at', 'preco', 'category', 'categoria']

const sem = (obj, chaves) => Object.fromEntries(Object.entries(obj).filter(([k]) => !chaves.includes(k)))

// Cada link tem os próprios produtos: o preço mora em products, então um produto
// compartilhado entre links faria a edição de preço num link mudar o outro.
// Devolve os ids das cópias na mesma ordem; se alguma falhar, apaga as que criou.
export async function copiarProdutos(produtos) {
  const criados = []
  const resultados = await Promise.allSettled(produtos.map(async p => {
    const { data, error } = await supabase.from('products')
      .insert(sem(p, PRODUTO_NAO_COPIAR)).select('id').single()
    if (error) throw error
    criados.push(data.id)
    return data.id
  }))
  const falha = resultados.find(r => r.status === 'rejected')
  if (falha) {
    if (criados.length) await supabase.from('products').delete().in('id', criados)
    throw falha.reason
  }
  return resultados.map(r => r.value)
}

// Duplica o grupo com todas as taxas/porcentagens/configurações e uma cópia de cada produto.
export async function duplicateLot(lotId) {
  const { data: lot, error: lotErr } = await supabase.from('lots').select('*').eq('id', lotId).single()
  if (lotErr) throw lotErr

  const { data: lps, error: lpErr } = await supabase
    .from('lot_products').select('manual_esgotado, product:products(*)').eq('lot_id', lotId)
  if (lpErr) throw lpErr
  const comProduto = lps.filter(lp => lp.product)

  const { data: novo, error: insErr } = await supabase
    .from('lots')
    .insert({ ...sem(lot, LOTE_NAO_COPIAR), nome: `${lot.nome} (cópia)`, status: 'aberto', link_compra: `grupo-${Date.now()}` })
    .select()
    .single()
  if (insErr) throw insErr

  let copias = []
  try {
    copias = await copiarProdutos(comProduto.map(lp => lp.product))
    if (copias.length) {
      const { error } = await supabase.from('lot_products').insert(copias.map((product_id, i) => ({
        lot_id: novo.id, product_id, manual_esgotado: comProduto[i].manual_esgotado
      })))
      if (error) throw error
    }
  } catch (e) {
    // Não deixa grupo vazio nem produtos órfãos para trás.
    await supabase.from('lots').delete().eq('id', novo.id)
    if (copias.length) await supabase.from('products').delete().in('id', copias)
    throw e
  }

  return novo
}
