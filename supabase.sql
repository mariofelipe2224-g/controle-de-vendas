-- Rode este script uma vez no Supabase: SQL Editor > New query > Run

create table if not exists produtos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome text not null,
  sku text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists compras (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  produto_id uuid not null references produtos(id) on delete cascade,
  data date not null,
  qtd integer not null check (qtd > 0),
  valor numeric(12,2) not null check (valor >= 0),
  parte text not null default '',
  obs text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists vendas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  produto_id uuid not null references produtos(id) on delete cascade,
  data date not null,
  qtd integer not null check (qtd > 0),
  valor numeric(12,2) not null check (valor >= 0),
  parte text not null default '',
  obs text not null default '',
  created_at timestamptz not null default now()
);

-- Cada usuário só enxerga e altera os próprios dados
alter table produtos enable row level security;
alter table compras  enable row level security;
alter table vendas   enable row level security;

create policy "produtos do dono" on produtos for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "compras do dono" on compras for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "vendas do dono" on vendas for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
