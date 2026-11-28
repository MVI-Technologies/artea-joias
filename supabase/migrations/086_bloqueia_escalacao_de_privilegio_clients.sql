-- =====================================================
-- MIGRATION 086: Bloqueia escalação de privilégio em clients
-- =====================================================
-- Achado da auditoria (reproduzido em produção): a policy
--   "Usuario ve o seu"  FOR ALL  USING (auth_id = auth.uid())
-- não tem WITH CHECK. No Postgres, um UPDATE sem WITH CHECK usa a própria
-- expressão do USING como checagem — então qualquer cliente logado podia
-- fazer PATCH na PRÓPRIA linha alterando `role` para 'admin', desde que
-- auth_id continuasse sendo o dele.
--
-- O trigger sync_role_on_client_change ainda propagava o novo role para o
-- raw_user_meta_data do auth.users, e a partir daí TODAS as policies de
-- admin (que testam clients.role = 'admin') passavam a liberar o usuário.
-- Na auditoria isso deu acesso total: alterar produtos, renomear e APAGAR
-- lotes de produção, e forjar romaneios para outros clientes.
--
-- Mesmo caminho servia para `approved` (auto-aprovação), `credito_disponivel`
-- (auto-crédito) e `saldo_devedor` (zerar a própria dívida).
--
-- Correção: trigger BEFORE UPDATE que só deixa mudar colunas privilegiadas
-- quem for admin de verdade (ou o backend com service_role / SQL direto).
-- Precisa ser trigger, e não WITH CHECK, porque WITH CHECK não enxerga OLD.
--
-- Colunas que o cliente continua editando normalmente (fluxo de "Meus Dados"
-- e "Meu Perfil"): nome, telefone, email, cpf, instagram, aniversario,
-- enderecos, cadastro_status, updated_at.

CREATE OR REPLACE FUNCTION public.enforce_client_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- auth.uid() nulo = chamada de backend (service_role nas Edge Functions)
  -- ou SQL direto/migration. Admin de verdade também passa.
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.role              IS DISTINCT FROM OLD.role
  OR NEW.approved          IS DISTINCT FROM OLD.approved
  OR NEW.auth_id           IS DISTINCT FROM OLD.auth_id
  OR NEW.saldo_devedor     IS DISTINCT FROM OLD.saldo_devedor
  OR NEW.credito_disponivel IS DISTINCT FROM OLD.credito_disponivel
  OR NEW.grupo             IS DISTINCT FROM OLD.grupo
  OR NEW.ultima_compra     IS DISTINCT FROM OLD.ultima_compra
  THEN
    RAISE EXCEPTION 'Alteração não permitida: campo administrativo de cliente.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_client_privileged_columns ON public.clients;
CREATE TRIGGER enforce_client_privileged_columns
  BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.enforce_client_privileged_columns();

COMMENT ON FUNCTION public.enforce_client_privileged_columns() IS
  'Impede que um cliente altere role/approved/saldo/credito/auth_id na propria linha. Admin e service_role passam. Ver migration 086.';
