# Controle de Vendas

Site simples para controlar compras, vendas, estoque e entregas dos seus produtos.
Roda direto no navegador: basta abrir o `index.html`. Não precisa de instalação nem de servidor.

## Abas

- **Resumo**: totais de compras, receita, lucro e valor em estoque; gráfico de vendas por mês
  (mensal ou acumulado); ranking de produtos (mais vendidos, mais lucrativos e parados);
  tabela mês a mês; estoque, lucro e margem por produto. Dá para filtrar tudo por mês.
- **Produtos**: cadastro com nome, SKU e preço de venda; mostra custo atual, lucro por unidade e margem.
- **Compras**: registra as compras e sugere o preço de venda (custo × multiplicador, padrão 1,60).
  Opcionalmente atualiza o preço de venda do produto.
- **Vendas**: registra as vendas, com o preço já preenchido a partir do preço do produto.
- **Entregas**: agenda entregas e retiradas por data (atrasadas, hoje, amanhã, próximos dias),
  com controle de estoque reservado, link para WhatsApp e o botão "Virar venda".

Todos os lançamentos e produtos podem ser editados e excluídos.

## Onde ficam os dados

### Na nuvem (Supabase), recomendado

Com o `config.js` preenchido, o site pede login (e-mail e senha) e salva tudo automaticamente
no Supabase. Qualquer computador que abrir o site e entrar com a mesma conta vê os mesmos dados.

- O status aparece no menu lateral: **Salvo na nuvem ✓**, **Salvando…** ou **Sem conexão**.
- Ao voltar para a janela, o site busca o que foi lançado em outro computador.
- Se dois computadores salvarem ao mesmo tempo, o site avisa e carrega a versão mais nova.
- No primeiro login de uma conta nova, os dados que já estão no navegador são enviados para a nuvem.

**Configurar (uma vez):**

1. Crie um projeto grátis em [supabase.com](https://supabase.com).
2. No projeto, abra **SQL Editor → New query**, cole o conteúdo de [`supabase.sql`](supabase.sql) e clique em **Run**.
3. Em **Project Settings → API Keys** (e **Data API** para a URL), copie a *Project URL* e a chave
   *publishable* (ou *anon*) para o [`config.js`](config.js). **Nunca** use a chave *secret/service_role*.
4. Abra o `index.html`, clique em **Criar conta** e confirme pelo e-mail que o Supabase enviar.

Projetos grátis do Supabase são pausados depois de 7 dias sem uso. Para reativar, entre no painel
e clique em **Restore project**.

### Sem nuvem

Com o `config.js` vazio, os dados ficam só **no navegador** (localStorage) deste computador.

### Backup

Use **Baixar backup (JSON)** na aba Resumo de vez em quando. **Restaurar backup** pode substituir
os dados atuais pelos do arquivo ou somar os dois.

O lucro é calculado como receita menos o custo **de cada unidade vendida**, sem média: a primeira
unidade comprada é a primeira vendida (PEPS). Ex.: comprou 2 a R$ 200 e depois 2 a R$ 125; as duas
primeiras vendas custam R$ 200 cada e as seguintes, R$ 125. O custo de cada venda aparece ao passar
o mouse no lucro da lista "Vendas do mês".

## Arquivos

- `index.html`, `style.css`, `app.js`: o site.
- `nuvem.js`: login e sincronização com o Supabase.
- `config.js`: endereço e chave publishable do projeto Supabase.
- `supabase.sql`: cria a tabela no Supabase (rodar uma vez).
