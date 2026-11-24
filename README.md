# Controle de Vendas

Site simples para controlar compras, vendas, estoque e entregas dos seus produtos.
Roda direto no navegador: basta abrir o `index.html`. Não precisa de instalação nem de servidor.

## Abas

- **Resumo**: totais de compras, receita, lucro e valor em estoque; gráfico de vendas por mês
  (mensal ou acumulado); ranking de produtos (mais vendidos, mais lucrativos e parados);
  tabela mês a mês; estoque, lucro e margem por produto. Dá para filtrar tudo por mês.
- **Produtos**: cadastro com nome, SKU e preço de venda; mostra custo médio, lucro por unidade e margem.
- **Compras**: registra as compras e sugere o preço de venda (custo × multiplicador, padrão 1,60).
  Opcionalmente atualiza o preço de venda do produto.
- **Vendas**: registra as vendas, com o preço já preenchido a partir do preço do produto.
- **Entregas**: agenda entregas e retiradas por data (atrasadas, hoje, amanhã, próximos dias),
  com controle de estoque reservado, link para WhatsApp e o botão "Virar venda".

Todos os lançamentos e produtos podem ser editados e excluídos.

## Onde ficam os dados

Os dados ficam salvos **no navegador** (localStorage) do computador onde o site foi aberto.
Use **Baixar backup (JSON)** na aba Resumo com frequência. Para levar os dados para outro
computador ou navegador, use **Restaurar backup**.

O lucro é calculado como receita menos (quantidade vendida × custo médio de compra).

## Arquivos

- `index.html`, `style.css`, `app.js`: o site.
- `config.js` e `supabase.sql`: preparação para uma futura versão com dados na nuvem (Supabase).
  O site atual ainda não os usa.
