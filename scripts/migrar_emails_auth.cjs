// Migra o e-mail de login (auth.users.email) das contas legadas que ainda usam
// o e-mail sintetico {telefone}@artea.local para o e-mail real de clients.email.
//
// Contexto: a migracao "e-mail como login" foi feita no codigo, mas o e-mail das
// contas existentes nunca foi migrado no Auth. Resultado: a cliente digita o
// e-mail dela, o GoTrue nao acha ninguem e o erro parece "senha errada".
//
// Usa a Admin API (caminho suportado), que atualiza auth.users e auth.identities
// de forma consistente. NAO escreve direto nas tabelas do schema auth.
//
// A lista vem da tabela public._backup_migracao_email_20261118 (snapshot completo de users+identities, revalidado em 18/11), que ja foi
// gravada e serve tambem de rollback. Ela contem apenas as 107 contas seguras:
// formato de e-mail valido, sem duplicatas e sem colisao com outra conta.
//
// Uso:
//   node scripts/migrar_emails_auth.cjs --dry    (simula, nao altera nada)
//   node scripts/migrar_emails_auth.cjs          (executa)
//
// Depois de migrar: a conta sintetica deixa de existir, entao essas clientes
// passam a entrar SOMENTE pelo e-mail. O login por telefone continua na tela
// para quem ainda nao migrou.

const fs = require('fs')
const path = require('path')

const env = {}
for (const line of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_0-9]+)\s*=\s*(.*)$/)
  if (m) env[m[1]] = m[2].trim()
}

const URL = env.VITE_SUPABASE_URL
const SRV = env.SUPABASE_SERVICE_ROLE_KEY
if (!URL || !SRV) {
  console.error('Faltando VITE_SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY no .env')
  process.exit(1)
}

const DRY = process.argv.includes('--dry')
// --rollback devolve cada conta ao e-mail sintetico que ela tinha antes.
const ROLLBACK = process.argv.includes('--rollback')
// --only=<auth_id> migra uma unica conta (teste canario).
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7)
const headers = { apikey: SRV, Authorization: `Bearer ${SRV}`, 'Content-Type': 'application/json' }

async function main() {
  const res = await fetch(
    `${URL}/rest/v1/_backup_migracao_email_20261118?select=auth_id,nome,email_antigo,email_novo&order=nome${ONLY ? `&auth_id=eq.${ONLY}` : ''}`,
    { headers }
  )
  if (!res.ok) {
    console.error('Erro ao ler o snapshot:', res.status, await res.text())
    process.exit(1)
  }
  const linhas = await res.json()
  console.log(`${linhas.length} contas na lista${DRY ? '  (SIMULACAO — nada sera alterado)' : ''}\n`)

  let ok = 0
  const falhas = []

  for (const row of linhas) {
    const destino = ROLLBACK ? row.email_antigo : row.email_novo
    const origem = ROLLBACK ? row.email_novo : row.email_antigo

    // Confere o estado ao vivo: so mexe se o Auth ainda estiver no e-mail de origem.
    const atual = await fetch(`${URL}/auth/v1/admin/users/${row.auth_id}`, { headers }).then(r => r.json()).catch(() => ({}))
    const emailAtual = String(atual.email || '').toLowerCase()
    if (emailAtual === destino.toLowerCase()) { console.log(`  ja   ${destino}`); continue }
    if (emailAtual !== origem.toLowerCase()) {
      falhas.push(`${String(row.nome || '').trim()} | pulada: Auth esta em "${emailAtual}", esperado "${origem}"`)
      continue
    }

    if (DRY) {
      console.log(`  [dry] ${ROLLBACK ? row.email_novo : row.email_antigo}  ->  ${destino}`)
      ok++
      continue
    }

    const r = await fetch(`${URL}/auth/v1/admin/users/${row.auth_id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ email: destino, email_confirm: true })
    })
    let body
    try { body = await r.json() } catch { body = {} }

    if (r.ok && String(body.email || '').toLowerCase() === destino.toLowerCase()) {
      ok++
      console.log(`  ok   ${destino}`)
    } else {
      const motivo = body.msg || body.error_description || body.message || `HTTP ${r.status}`
      falhas.push(`${String(row.nome || '').trim()} | ${destino} | ${motivo}`)
      console.log(`  FALHA ${destino} — ${motivo}`)
    }

    await new Promise(s => setTimeout(s, 120)) // nao estourar o rate limit do GoTrue
  }

  console.log(`\nMigradas: ${ok}/${linhas.length}`)
  if (falhas.length) {
    console.log('\nFalhas:')
    falhas.forEach(f => console.log('  -', f))
  }
}

main().catch(e => { console.error(e); process.exit(1) })
