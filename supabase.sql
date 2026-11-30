-- Rode este script uma vez no Supabase: SQL Editor > New query > cole tudo > Run
-- Guarda todos os dados do Controle de Vendas (produtos, compras, vendas, entregas)
-- em uma linha por usuário. Cada usuário só enxerga e altera os próprios dados.

create table if not exists controle_dados (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  dados jsonb not null default '{}'::jsonb,
  versao bigint not null default 1,          -- aumenta a cada gravação (evita um computador apagar o que o outro salvou)
  atualizado_em timestamptz not null default now()
);

alter table controle_dados enable row level security;

drop policy if exists "dono lê" on controle_dados;
drop policy if exists "dono cria" on controle_dados;
drop policy if exists "dono altera" on controle_dados;

create policy "dono lê" on controle_dados for select
  using (user_id = auth.uid());
create policy "dono cria" on controle_dados for insert
  with check (user_id = auth.uid());
create policy "dono altera" on controle_dados for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update on controle_dados to authenticated;
