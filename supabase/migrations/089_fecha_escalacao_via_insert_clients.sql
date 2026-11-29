-- =====================================================
-- MIGRATION 089: Fecha a escalação de privilégio via DELETE + INSERT
-- =====================================================
-- A 086 bloqueou o cliente de mudar role/approved/saldo/crédito num UPDATE
-- da própria linha, mas deixou outro caminho aberto:
--   1. a policy "Usuario ve o seu" é FOR ALL, então inclui DELETE: o
--      cliente apaga a própria linha de clients;
--   2. a policy "Novos usuários podem se registrar" deixa inserir uma linha
--      com auth_id = auth.uid(), sem olhar as outras colunas;
--   3. o trigger da 086 só roda em UPDATE.
-- Resultado: apagar e recriar a própria linha com role = 'admin'.
--
-- Correção:
--   - o trigger da 086 passa a valer também em INSERT;
--   - "Usuario ve o seu" (FOR ALL) vira só UPDATE da própria linha, com
--     WITH CHECK. Leitura já é coberta por "Ler proprio perfil"; DELETE fica
--     só para admin ("Admins ver tudo").
--
-- Fluxos que continuam iguais: cadastro (handle_new_user é SECURITY DEFINER
-- e roda sem auth.uid()), Edge Functions com service_role, Meus Dados /
-- Meu Perfil (UPDATE da própria linha) e tudo que o admin faz.

CREATE OR REPLACE FUNCTION public.enforce_client_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- auth.uid() nulo = backend (service_role, trigger de cadastro) ou SQL
  -- direto/migration. Admin de verdade também passa.
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Cliente criando a própria linha: só com os valores de um cadastro novo.
    IF COALESCE(NEW.role, 'cliente') <> 'cliente'
    OR COALESCE(NEW.approved, false)
    OR COALESCE(NEW.saldo_devedor, 0) <> 0
    OR COALESCE(NEW.credito_disponivel, 0) <> 0
    OR NEW.ultima_compra IS NOT NULL
    OR COALESCE(NEW.grupo, 'Grupo Compras') <> 'Grupo Compras'  -- default da coluna
    THEN
      RAISE EXCEPTION 'Alteração não permitida: campo administrativo de cliente.'
        USING ERRCODE = 'check_violation';
    END IF;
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
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.enforce_client_privileged_columns();

DROP POLICY IF EXISTS "Usuario ve o seu" ON public.clients;
DROP POLICY IF EXISTS "Cliente edita o proprio perfil" ON public.clients;
CREATE POLICY "Cliente edita o proprio perfil"
  ON public.clients FOR UPDATE
  TO authenticated
  USING (auth_id = auth.uid())
  WITH CHECK (auth_id = auth.uid());
