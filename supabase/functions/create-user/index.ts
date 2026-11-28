import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req: Request) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // --- Autorizacao: somente admin (auditoria 26/09/2026) -------------
    // Esta funcao usa SERVICE_ROLE e esta publicada com verify_jwt=false,
    // entao precisa validar o chamador aqui dentro. O papel vem da tabela
    // clients (fonte de verdade), NUNCA de user_metadata: o proprio usuario
    // consegue escrever no metadata via auth.updateUser.
    const _jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!_jwt) {
      return new Response(
        JSON.stringify({ error: 'Nao autenticado' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    const { data: { user: _caller }, error: _callerErr } = await supabase.auth.getUser(_jwt);
    if (_callerErr || !_caller) {
      return new Response(
        JSON.stringify({ error: 'Sessao invalida' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    const { data: _callerClient } = await supabase
      .from('clients').select('role').eq('auth_id', _caller.id).maybeSingle();
    if (_callerClient?.role !== 'admin') {
      return new Response(
        JSON.stringify({ error: 'Acesso restrito a administradores' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    // -------------------------------------------------------------------

    const { email, password, nome, telefone, role, instagram, cpf, aniversario, grupo, approved, cadastro_status, enderecos } = await req.json();

    if (!password || !nome || !telefone) {
        return new Response(
            JSON.stringify({ error: 'Nome, telefone e senha são obrigatórios' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }

    // 0. Validation: Check if email or phone already exists in clients
    let dupQuery = supabase
      .from('clients')
      .select('id, email, telefone, auth_id');
    // Build OR filter: always filter by phone; add email only when provided
    const orParts = [`telefone.eq.${telefone}`];
    if (email) orParts.push(`email.eq.${email}`);
    dupQuery = dupQuery.or(orParts.join(','));
    const { data: existingClients } = await dupQuery;

    let clientToUpdateId = null;

    if (existingClients && existingClients.length > 0) {
        // Check if any has auth_id
        const registered = existingClients.find(c => c.auth_id);
        if (registered) {
            return new Response(
                JSON.stringify({ error: 'Usuário (email ou telefone) já cadastrado no sistema.' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }
        
        // No auth_id found. We can backfill.
        // Prioritize matching by email, otherwise take the first one (phone match)
        const match = existingClients.find(c => c.email === email) || existingClients[0];
        clientToUpdateId = match.id;
        console.log(`Backfilling auth for existing client: ${clientToUpdateId}`);
    }

    // 1. Create user in Supabase Auth.
    // Se um e-mail real foi informado, ele passa a ser a identidade de
    // autenticação (fluxo principal por e-mail). Sem e-mail, mantém o
    // padrão legado {telefone}@artea.local — a conta segue pelo fluxo de
    // migração obrigatória de e-mail no próximo login.
    const phoneFormated = telefone.replace(/[^\d+]/g, '');
    const normalizedEmail = email ? String(email).trim().toLowerCase() : '';
    const authEmail = normalizedEmail || `${phoneFormated.replace(/\+/g, '')}@artea.local`;

    // We send 'legacy_migration': 'true' to bypass the handle_new_user trigger
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email: authEmail,
      password,
      email_confirm: true,
      user_metadata: {
        name: nome,
        role: role || 'cliente',
        legacy_migration: 'true',
        email_real: email // Store real email in metadata
      }
    });

    if (authError) {
      console.error('Auth create error:', authError);
      throw new Error(`Erro ao criar usuário na autenticação: ${authError.message}`);
    }

    const userId = authData.user.id;

    // 2. Create or Update record in clients table
    let clientError;

    if (clientToUpdateId) {
        // Update existing client
        const { error } = await supabase
          .from('clients')
          .update({
            auth_id: userId,
            // Ensure essential fields are synced/updated if provided
            email: email, 
            role: role || 'cliente',
            // Only update these if they are provided to avoid overwriting with null
            ...(instagram ? { instagram } : {}),
            ...(cpf ? { cpf } : {}),
            ...(aniversario ? { aniversario } : {}),
            ...(grupo ? { grupo } : {}),
            ...(enderecos ? { enderecos } : {})
          })
          .eq('id', clientToUpdateId);
          
        clientError = error;
    } else {
        // Insert new client — let DB generate its own UUID to avoid conflicts with the handle_new_user trigger
        const { error } = await supabase
          .from('clients')
          .insert({
            auth_id: userId,
            email: email || null, // email is optional
            nome,
            telefone,
            role: role || 'cliente',
            instagram: instagram || null,
            cpf: cpf || null,
            aniversario: aniversario || null,
            grupo: grupo || 'Grupo Compras',
            cadastro_status: cadastro_status || 'pendente',
            approved: approved !== undefined ? approved : false,
            enderecos: enderecos || []
          });
          
        clientError = error;
    }

    if (clientError) {
      console.error('Client text insert/update error:', clientError);
      // Rollback: delete the auth user if client record creation fails
      await supabase.auth.admin.deleteUser(userId);
      throw new Error(`Erro ao criar/atualizar cliente: ${clientError.message}`);
    }

    return new Response(
      JSON.stringify({ user: authData.user, message: 'User created successfully' }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );

  } catch (error: any) {
    return new Response(
      JSON.stringify({ error: error.message }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      }
    );
  }
});
