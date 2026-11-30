const LOCAL_KEY = 'controle-vendas-v1'; // dados salvos no navegador
let db = { produtos: [], compras: [], vendas: [], entregas: [], config: {} };
const MULT_PADRAO = 1.6; // preço sugerido = custo × multiplicador

const $ = (s) => document.querySelector(s);
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso) => iso.split('-').reverse().join('/');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nomeProduto = (id) => (db.produtos.find((p) => p.id === id) || { nome: '(removido)' }).nome;
const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hoje = () => isoLocal(new Date());
const amanha = () => { const d = new Date(); d.setDate(d.getDate() + 1); return isoLocal(d); };

// ---------- dados (navegador + nuvem, ver nuvem.js) ----------
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const salvar = () => {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(db));
  if (window.nuvem) window.nuvem.agendar();
};

async function carregar() {
  try {
    const d = JSON.parse(localStorage.getItem(LOCAL_KEY));
    if (d && d.produtos && d.compras && d.vendas) db = d;
  } catch { /* começa vazio */ }
  normalizar();
  render();
  prepararCompra(); // depois do render, para a lista de produtos já estar preenchida
  if (window.nuvem) window.nuvem.iniciar(); // login e dados da nuvem
  else procurarRecuperaveis();
}

// completa campos que podem faltar em dados antigos ou vindos de um backup
function normalizar() {
  delete db.exportadoEm;
  db.config = { multiplicador: MULT_PADRAO, ...db.config };
  db.entregas = db.entregas || [];
  // compras antigas (de antes da sugestão de preço) ficam com o multiplicador padrão gravado
  db.compras.forEach((c) => { if (c.mult == null) c.mult = db.config.multiplicador; });
}

async function inserir(tabela, linha) {
  const item = { id: uid(), ...linha };
  if (tabela !== 'produtos') { item.produtoId = item.produto_id; delete item.produto_id; }
  db[tabela].push(item);
  if (tabela === 'produtos') db.produtos.sort((x, y) => x.nome.localeCompare(y.nome));
  salvar(); render();
}
async function atualizar(tabela, id, campos) {
  const item = db[tabela].find((x) => x.id === id);
  if (!item) return;
  Object.assign(item, campos);
  if (tabela === 'produtos') db.produtos.sort((x, y) => x.nome.localeCompare(y.nome));
  salvar(); render();
}
async function apagar(tabela, id) {
  db[tabela] = db[tabela].filter((x) => x.id !== id);
  if (tabela === 'produtos') {
    db.compras = db.compras.filter((x) => x.produtoId !== id);
    db.vendas = db.vendas.filter((x) => x.produtoId !== id);
    db.entregas = db.entregas.filter((x) => x.produtoId !== id);
  }
  salvar(); render();
}

// Adiciona um conjunto de dados (formato do backup) aos atuais
async function importarDados(d) {
  const novoId = {};
  for (const p of d.produtos) { novoId[p.id] = uid(); db.produtos.push({ id: novoId[p.id], nome: p.nome, sku: p.sku || '', preco: p.preco ?? null }); }
  (d.entregas || []).filter((m) => novoId[m.produtoId]).forEach((m) => db.entregas.push({ ...m, id: uid(), produtoId: novoId[m.produtoId] }));
  for (const tabela of ['compras', 'vendas']) {
    d[tabela].filter((m) => novoId[m.produtoId]).forEach((m) => db[tabela].push({
      id: uid(), produtoId: novoId[m.produtoId], data: m.data, qtd: m.qtd, valor: m.valor, parte: m.parte || '', obs: m.obs || '',
      ...(tabela === 'compras' ? { mult: m.mult || db.config.multiplicador } : {}),
    }));
  }
  salvar(); render();
}

// ---------- recuperar lançamentos guardados neste navegador que não estão nos dados atuais ----------
// Cópias de segurança: "-antes-da-nuvem-*" (login trocou os dados daqui pelos da nuvem) e
// "-conflito-*" (gravação recusada porque outro computador salvou antes).
const TIPOS_REC = [['vendas', 'Venda'], ['compras', 'Compra'], ['entregas', 'Entrega']];
let recuperaveis = null;

function copiasLocais() {
  const r = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(LOCAL_KEY + '-') || k.endsWith('-recuperado')) continue;
    try { const d = JSON.parse(localStorage.getItem(k)); if (d && d.produtos) r.push([k, d]); } catch { /* ignora */ }
  }
  return r;
}

function procurarRecuperaveis() {
  const ids = {};
  for (const [t] of TIPOS_REC) ids[t] = new Set((db[t] || []).map((x) => x.id));
  const itens = [], vistos = new Set(), prodBackup = {}, chaves = [];
  for (const [k, d] of copiasLocais()) {
    chaves.push(k);
    (d.produtos || []).forEach((p) => { prodBackup[p.id] = prodBackup[p.id] || p; });
    for (const [t, rotulo] of TIPOS_REC) {
      for (const x of d[t] || []) {
        if (!x || !x.id || ids[t].has(x.id) || vistos.has(t + x.id)) continue;
        vistos.add(t + x.id);
        itens.push({ t, rotulo, x });
      }
    }
  }
  recuperaveis = { itens, prodBackup, chaves };
  if (!itens.length && chaves.length) arquivarCopias(); // nada faltando: só guarda as cópias de lado
  renderRecuperar();
}

function renderRecuperar() {
  const box = $('#recuperar'), r = recuperaveis;
  if (!r || !r.itens.length) { box.hidden = true; box.innerHTML = ''; return; }
  const nomeP = (id) => (db.produtos.find((p) => p.id === id) || r.prodBackup[id] || { nome: '(produto removido)' }).nome;
  const ordem = r.itens.map((it, i) => ({ it, i })).sort((a, b) => b.it.x.data.localeCompare(a.it.x.data));
  const cont = TIPOS_REC.map(([t, rot]) => [r.itens.filter((i) => i.t === t).length, rot])
    .filter(([n]) => n).map(([n, rot]) => `<b>${n}</b> ${rot.toLowerCase()}(s)`).join(', ');
  box.hidden = false;
  box.innerHTML = `<h2>⚠️ Lançamentos que estão só neste navegador</h2>
    <p>Encontrei ${cont} guardados neste computador que <b>não estão nos seus dados atuais</b>
      (por exemplo, de antes de entrar na nuvem). Marque o que quer recuperar.
      Se algum você apagou de propósito, desmarque.</p>
    <div class="table-wrap"><table>
      <thead><tr><th><input type="checkbox" id="rec-todos" checked aria-label="Marcar todos"></th><th>Tipo</th><th>Data</th><th>Produto</th>
        <th>Qtd</th><th>Preço un.</th><th>Total</th><th>Cliente / fornecedor</th><th>Obs</th></tr></thead>
      <tbody>${ordem.map(({ it, i }) => `<tr><td><input type="checkbox" class="rec-item" data-i="${i}" checked></td>
        <td>${it.rotulo}</td><td>${dataBR(it.x.data)}</td><td>${esc(nomeP(it.x.produtoId))}</td><td>${it.x.qtd}</td>
        <td>${brl(+it.x.valor || 0)}</td><td><b>${brl(it.x.qtd * it.x.valor || 0)}</b></td><td>${esc(it.x.parte)}</td><td>${esc(it.x.obs)}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="rec-acoes">
      <button type="button" id="rec-ok">Recuperar marcados</button>
      <button type="button" id="rec-descartar" class="cancelar">Não recuperar</button>
    </div>`;
}

// guarda as cópias já tratadas com outro nome (não aparecem mais, mas continuam no navegador)
function arquivarCopias() {
  for (const k of (recuperaveis || { chaves: [] }).chaves) {
    const v = localStorage.getItem(k);
    if (v != null) { localStorage.setItem(k + '-recuperado', v); localStorage.removeItem(k); }
  }
  recuperaveis = null;
  renderRecuperar();
}

function recuperarSelecionados() {
  const r = recuperaveis;
  const sel = [...document.querySelectorAll('.rec-item:checked')].map((c) => r.itens[+c.dataset.i]);
  if (!sel.length) return alert('Nenhum lançamento marcado.');
  const mapa = {};
  // usa o mesmo produto se ele ainda existe (pelo id ou pelo nome); senão recria
  const produtoPara = (id) => {
    if (mapa[id]) return mapa[id];
    if (db.produtos.some((p) => p.id === id)) return (mapa[id] = id);
    const b = r.prodBackup[id];
    if (!b) return null;
    const igual = db.produtos.find((p) => p.nome.trim().toLowerCase() === b.nome.trim().toLowerCase());
    if (igual) return (mapa[id] = igual.id);
    db.produtos.push({ id: b.id, nome: b.nome, sku: b.sku || '', preco: b.preco ?? null });
    return (mapa[id] = b.id);
  };
  let n = 0;
  for (const it of sel) {
    const pid = produtoPara(it.x.produtoId);
    if (!pid) continue;
    db[it.t].push({ ...it.x, produtoId: pid });
    n++;
  }
  db.produtos.sort((x, y) => x.nome.localeCompare(y.nome));
  normalizar();
  salvar();
  arquivarCopias();
  render();
  toast(`${n} lançamento(s) recuperado(s).`);
}

document.addEventListener('click', (e) => {
  const id = e.target.id;
  if (id === 'rec-todos') document.querySelectorAll('.rec-item').forEach((c) => { c.checked = e.target.checked; });
  else if (id === 'rec-ok') recuperarSelecionados();
  else if (id === 'rec-descartar' && confirm('Não recuperar esses lançamentos? Eles deixam de aparecer aqui.')) arquivarCopias();
});

// ---------- cálculos ----------
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const nomeMes = (ym) => `${MESES[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
let mesSel = ''; // '' = todos os meses; senão 'AAAA-MM'
const doMes = (m) => !mesSel || m.data.startsWith(mesSel);

function listaMeses() {
  const s = new Set([...db.compras, ...db.vendas].map((m) => m.data.slice(0, 7)));
  return [...s].sort().reverse();
}

// ---------- custo de cada unidade (PEPS: a primeira unidade comprada é a primeira vendida) ----------
// Cada venda usa o custo das compras mais antigas que ainda têm unidades (não é média).
// Se vender mais do que foi comprado, as unidades a mais usam o custo da última compra.
let peps = { venda: {}, estoque: {}, proximo: {} };
function calcularPeps() {
  const ordenar = (lista) => lista.map((x, i) => ({ x, i }))
    .sort((a, b) => a.x.data.localeCompare(b.x.data) || a.i - b.i).map((o) => o.x);
  const r = { venda: {}, estoque: {}, proximo: {} };
  for (const p of db.produtos) {
    const lotes = ordenar(db.compras.filter((c) => c.produtoId === p.id)).map((c) => ({ qtd: c.qtd, valor: c.valor }));
    const ultimo = lotes.length ? lotes[lotes.length - 1].valor : 0;
    let i = 0;
    for (const v of ordenar(db.vendas.filter((x) => x.produtoId === p.id))) {
      let falta = v.qtd, custo = 0;
      const partes = [];
      while (falta > 0 && i < lotes.length) {
        const usa = Math.min(falta, lotes[i].qtd);
        custo += usa * lotes[i].valor;
        partes.push({ qtd: usa, valor: lotes[i].valor });
        lotes[i].qtd -= usa; falta -= usa;
        if (!lotes[i].qtd) i++;
      }
      if (falta > 0) { custo += falta * ultimo; partes.push({ qtd: falta, valor: ultimo }); }
      r.venda[v.id] = { custo, partes };
    }
    r.estoque[p.id] = lotes.slice(i).filter((l) => l.qtd > 0);
    r.proximo[p.id] = r.estoque[p.id].length ? r.estoque[p.id][0].valor : ultimo;
  }
  peps = r;
}
const custoVenda = (v) => (peps.venda[v.id] || { custo: 0 }).custo;
const lucroVenda = (v) => v.qtd * v.valor - custoVenda(v);
// "2 × R$ 200,00 + 1 × R$ 125,00" (junta unidades seguidas com o mesmo custo)
function fmtLotes(partes) {
  const j = [];
  for (const p of partes) { const u = j[j.length - 1]; if (u && u.valor === p.valor) u.qtd += p.qtd; else j.push({ ...p }); }
  return j.map((p) => `${p.qtd} × ${brl(p.valor)}`).join(' + ');
}

function resumoProdutos() {
  calcularPeps();
  return db.produtos.map((p) => {
    const compras = db.compras.filter((c) => c.produtoId === p.id);
    const vendasTodas = db.vendas.filter((v) => v.produtoId === p.id);
    const vendas = vendasTodas.filter(doMes);
    const qtdComprada = compras.reduce((s, c) => s + c.qtd, 0);
    const qtdTotalVendida = vendasTodas.reduce((s, v) => s + v.qtd, 0);
    const qtdVendida = vendas.reduce((s, v) => s + v.qtd, 0);
    const receita = vendas.reduce((s, v) => s + v.qtd * v.valor, 0);
    const custoVendido = vendas.reduce((s, v) => s + custoVenda(v), 0);
    const lotes = peps.estoque[p.id] || [];
    // estoque e custos são sempre acumulados; vendas/receita/lucro seguem o mês escolhido
    return {
      p, comprado: qtdComprada, vendidoTotal: qtdTotalVendida, estoque: qtdComprada - qtdTotalVendida,
      custoAtual: peps.proximo[p.id] || 0, lotes, valorEstoque: lotes.reduce((s, l) => s + l.qtd * l.valor, 0),
      partesVendidas: vendas.flatMap((v) => (peps.venda[v.id] || { partes: [] }).partes),
      qtdVendida, receita, custoVendido, lucro: receita - custoVendido,
    };
  });
}
const pct = (n) => `${(n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const diasEntre = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

// ranking: vendidos/lucro seguem o mês escolhido; parados olham sempre a data de hoje
function renderRanking(linhas) {
  $('#titulo-ranking').textContent = mesSel ? `Ranking de produtos — ${nomeMes(mesSel)}` : 'Ranking de produtos';
  const lista = (itens, valor, texto, sub) => {
    if (!itens.length) return '<li class="vazio">Nada para mostrar.</li>';
    const max = Math.max(...itens.map((x) => Math.abs(valor(x))), 1e-9);
    return itens.map((x, i) => `<li>
      <div class="linha-rank"><span><span class="pos-rank">${i + 1}.</span>${esc(x.p.nome)}</span><b>${texto(x)}</b></div>
      <div class="trilho"><i class="${valor(x) < 0 ? 'neg' : ''}" style="width:${(Math.abs(valor(x)) / max) * 100}%"></i></div>
      ${sub ? `<div class="sub">${sub(x)}</div>` : ''}</li>`).join('');
  };
  const vendidos = linhas.filter((l) => l.qtdVendida > 0).sort((a, b) => b.qtdVendida - a.qtdVendida).slice(0, 5);
  $('#rank-vendidos').innerHTML = lista(vendidos, (l) => l.qtdVendida, (l) => `${l.qtdVendida} un.`, (l) => `Receita ${brl(l.receita)}`);

  const lucrativos = linhas.filter((l) => l.qtdVendida > 0).sort((a, b) => b.lucro - a.lucro).slice(0, 5);
  $('#rank-lucro').innerHTML = lista(lucrativos, (l) => l.lucro, (l) => brl(l.lucro),
    (l) => `Margem ${l.receita ? pct(l.lucro / l.receita) : '—'}`);

  const parados = linhas.filter((l) => l.estoque > 0).map((l) => {
    const datas = db.vendas.filter((v) => v.produtoId === l.p.id).map((v) => v.data).sort();
    const desdeCompra = db.compras.filter((c) => c.produtoId === l.p.id).map((c) => c.data).sort()[0];
    const ultima = datas[datas.length - 1];
    return { ...l, ultima, dias: diasEntre(ultima || desdeCompra || hoje(), hoje()) };
  }).filter((l) => l.dias >= 30).sort((a, b) => b.dias - a.dias).slice(0, 5);
  $('#rank-parados').innerHTML = lista(parados, (l) => l.dias,
    (l) => `${l.dias} dias`,
    (l) => `${l.estoque} un. em estoque (${brl(l.valorEstoque)}) · ${l.ultima ? 'última venda ' + dataBR(l.ultima) : 'nunca vendido'}`);
}

function estoqueDe(produtoId) {
  const r = resumoProdutos().find((x) => x.p.id === produtoId);
  return r ? r.estoque : 0;
}

// ---------- gráfico ----------
let modoGrafico = 'mensal'; // 'mensal' | 'acumulado'
const brlCurto = (n) => (Math.abs(n) >= 1000
  ? 'R$ ' + (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil'
  : brl(n).replace(/,00$/, ''));
const mesCurto = (ym) => `${MESES[+ym.slice(5, 7) - 1].slice(0, 3)}/${ym.slice(2, 4)}`;

function renderGrafico() {
  const box = $('#grafico');
  $('#grafico-tip').hidden = true;
  const meses = listaMeses().slice().reverse(); // do mais antigo ao mais recente
  $('#titulo-grafico').textContent = modoGrafico === 'mensal' ? 'Vendas por mês' : 'Vendas acumuladas';
  if (!meses.length) { box.innerHTML = '<div class="vazio">Lance vendas para ver o gráfico.</div>'; return; }

  let acum = 0;
  const pontos = meses.map((ym) => {
    const vs = db.vendas.filter((v) => v.data.startsWith(ym));
    const mes = vs.reduce((s, v) => s + v.qtd * v.valor, 0);
    acum += mes;
    return { ym, mes, acum, qtd: vs.reduce((s, v) => s + v.qtd, 0), valor: modoGrafico === 'mensal' ? mes : acum };
  });

  const W = Math.max(box.clientWidth || 800, 280), H = 260;
  const m = { t: 22, r: 12, b: 26, l: 70 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  // escala "redonda" para o eixo Y
  const maxV = Math.max(...pontos.map((p) => p.valor), 1);
  const passoBruto = maxV / 4, pot = 10 ** Math.floor(Math.log10(passoBruto));
  const passo = [1, 2, 2.5, 5, 10].map((k) => k * pot).find((k) => k >= passoBruto);
  const topo = Math.ceil(maxV / passo) * passo;
  const y = (v) => m.t + ih - (v / topo) * ih;
  const bw = iw / pontos.length;
  const cx = (i) => m.l + bw * i + bw / 2;

  let svg = '';
  for (let v = 0; v <= topo + 1e-9; v += passo) {
    svg += `<line class="grade" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`;
    svg += `<text class="eixo" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${brlCurto(v)}</text>`;
  }
  // rótulos do eixo X: pula alguns se houver muitos meses
  const pula = Math.ceil(pontos.length / Math.max(1, Math.floor(iw / 56)));
  pontos.forEach((p, i) => {
    if (i % pula === 0 || i === pontos.length - 1)
      svg += `<text class="eixo" x="${cx(i)}" y="${H - 8}" text-anchor="middle">${mesCurto(p.ym)}</text>`;
  });

  if (modoGrafico === 'mensal') {
    const larg = Math.min(48, bw * 0.6), r = Math.min(4, larg / 2);
    pontos.forEach((p) => {
      const i = pontos.indexOf(p);
      const x0 = cx(i) - larg / 2, y0 = y(p.valor), h = m.t + ih - y0;
      if (h <= 0) return;
      const rr = Math.min(r, h);
      // barra com cantos arredondados só no topo, presa à base
      const d = `M${x0},${m.t + ih}V${y0 + rr}Q${x0},${y0} ${x0 + rr},${y0}H${x0 + larg - rr}Q${x0 + larg},${y0} ${x0 + larg},${y0 + rr}V${m.t + ih}Z`;
      svg += `<path class="barra ${mesSel && mesSel !== p.ym ? 'apagada' : ''}" d="${d}"/>`;
    });
  } else {
    const linha = pontos.map((p, i) => `${i ? 'L' : 'M'}${cx(i)},${y(p.valor)}`).join('');
    svg += `<path class="area" d="${linha}L${cx(pontos.length - 1)},${m.t + ih}L${cx(0)},${m.t + ih}Z"/>`;
    svg += `<path class="linha" d="${linha}"/>`;
    pontos.forEach((p, i) => { svg += `<circle class="ponto" cx="${cx(i)}" cy="${y(p.valor)}" r="${mesSel === p.ym ? 6 : 4}"/>`; });
  }
  // valor do último mês e do mês selecionado escritos no gráfico
  pontos.forEach((p, i) => {
    if (i === pontos.length - 1 || p.ym === mesSel)
      svg += `<text class="rotulo" x="${cx(i)}" y="${y(p.valor) - 8}" text-anchor="middle">${brlCurto(p.valor)}</text>`;
  });
  // áreas de hover/clique cobrindo a coluna inteira de cada mês
  pontos.forEach((p, i) => {
    svg += `<rect class="alvo" data-i="${i}" x="${m.l + bw * i}" y="${m.t}" width="${bw}" height="${ih}"/>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${$('#titulo-grafico').textContent}">${svg}</svg>`;

  const tip = $('#grafico-tip');
  box.querySelectorAll('.alvo').forEach((el) => {
    const i = +el.dataset.i, p = pontos[i];
    el.addEventListener('mouseenter', () => {
      tip.innerHTML = `${nomeMes(p.ym)}<b>${brl(p.mes)}</b>${p.qtd} un. vendidas`
        + (modoGrafico === 'acumulado' ? `<br>Acumulado: ${brl(p.acum)}` : '');
      const k = box.querySelector('svg').clientWidth / W;
      tip.style.left = `${8 + cx(i) * k}px`;
      tip.style.top = `${10 + y(p.valor) * k}px`;
      tip.hidden = false;
    });
    el.addEventListener('mouseleave', () => { tip.hidden = true; });
    el.addEventListener('click', () => selecionarMes(mesSel === p.ym ? '' : p.ym));
  });
}

document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
  modoGrafico = b.dataset.modo;
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('active', x === b));
  renderGrafico();
}));
let timerResize;
window.addEventListener('resize', () => { clearTimeout(timerResize); timerResize = setTimeout(renderGrafico, 150); });

// ---------- render ----------
function render() {
  const meses = listaMeses();
  if (mesSel && !meses.includes(mesSel)) mesSel = '';
  $('#meses').innerHTML = [['', 'Todos']].concat(meses.map((m) => [m, nomeMes(m)]))
    .map(([m, t]) => `<button class="chip ${m === mesSel ? 'active' : ''}" data-mes="${m}">${t}</button>`).join('');

  const linhas = resumoProdutos();
  const totalCompras = db.compras.filter(doMes).reduce((s, c) => s + c.qtd * c.valor, 0);
  const receita = linhas.reduce((s, l) => s + l.receita, 0);
  const lucro = linhas.reduce((s, l) => s + l.lucro, 0);
  const valorEstoque = linhas.reduce((s, l) => s + l.valorEstoque, 0);

  // itens em estoque: sempre a posição de hoje (não depende do mês escolhido)
  const itensEstoque = linhas.reduce((s, l) => s + Math.max(l.estoque, 0), 0);
  const comEstoque = linhas.filter((l) => l.estoque > 0).length;
  const reservadoTotal = (db.entregas || []).reduce((s, x) => s + x.qtd, 0);
  // produtos esgotados não entram na contagem deste cartão (aparecem como "Esgotado" na aba Produtos)
  const subEstoque = [`${comEstoque} produto(s) com estoque`,
    reservadoTotal ? `${reservadoTotal} reservado(s) p/ entregas` : ''].filter(Boolean).join(' · ');

  const ajuda = ajudaCards(linhas, { itensEstoque, totalCompras, receita, lucro, valorEstoque });
  $('#cards').innerHTML = [
    ['Itens em estoque', `${itensEstoque} un.`, subEstoque],
    [`Compras ${mesSel ? 'do mês' : '(total)'}`, brl(totalCompras)],
    [`Receita ${mesSel ? 'do mês' : '(total)'}`, brl(receita)],
    [`Lucro estimado ${mesSel ? 'do mês' : ''}`, `<span class="${lucro >= 0 ? 'pos' : 'neg'}">${brl(lucro)}</span>`],
    ['Valor em estoque (custo)', brl(valorEstoque)],
  ].map(([t, v, sub], i) => `<div class="card"><small>${t}</small><strong>${v}</strong>${sub ? `<span class="card-sub">${sub}</span>` : ''}
    <button class="ajuda-btn" type="button" aria-label="O que é ${t}?" title="O que é isto?">?</button>
    <div class="ajuda-pop" role="dialog">${ajuda[i]}</div></div>`).join('');

  renderGrafico();

  $('#titulo-resumo').textContent = mesSel ? `Estoque e lucro por produto — ${nomeMes(mesSel)}` : 'Estoque e lucro por produto';
  $('#tabela-resumo tbody').innerHTML = linhas.length ? linhas.map((l) => `<tr>
    <td>${esc(l.p.nome)}</td><td>${l.estoque}</td><td>${brl(l.custoAtual)}</td>
    <td>${l.qtdVendida}</td><td>${brl(l.receita)}</td>
    <td class="${l.lucro >= 0 ? 'pos' : 'neg'}">${brl(l.lucro)}</td>
    <td class="${l.lucro >= 0 ? 'pos' : 'neg'}">${l.receita ? pct(l.lucro / l.receita) : '—'}</td></tr>`).join('')
    : '<tr><td class="empty" colspan="7">Cadastre um produto para começar.</td></tr>';
  renderRanking(linhas);


  // mês escolhido: as vendas dele aparecem primeiro, logo abaixo dos botões de mês
  $('#vendas-mes').hidden = !mesSel;
  if (mesSel) {
    const vs = db.vendas.filter((v) => v.data.startsWith(mesSel)).sort((a, b) => b.data.localeCompare(a.data));
    const tot = vs.reduce((s, v) => s + v.qtd * v.valor, 0);
    const luc = vs.reduce((s, v) => s + lucroVenda(v), 0);
    $('#titulo-vendas-mes').textContent = `Vendas de ${nomeMes(mesSel)}`;
    $('#totais-vendas-mes').innerHTML = `<b>${vs.length}</b> venda(s) · <b>${vs.reduce((s, v) => s + v.qtd, 0)}</b> un. · total <b>${brl(tot)}</b> · lucro <b class="${luc >= 0 ? 'pos' : 'neg'}">${brl(luc)}</b>`;
    $('#tabela-vendas-mes tbody').innerHTML = vs.length ? vs.map((v) => {
      const l = lucroVenda(v), pv = peps.venda[v.id];
      const dica = pv ? `Custo: ${fmtLotes(pv.partes)} = ${brl(pv.custo)}` : '';
      return `<tr><td>${dataBR(v.data)}</td><td>${esc(nomeProduto(v.produtoId))}</td><td>${v.qtd}</td>
        <td>${brl(v.valor)}</td><td><b>${brl(v.qtd * v.valor)}</b></td><td class="${l >= 0 ? 'pos' : 'neg'}" title="${dica}">${brl(l)}</td>
        <td>${esc(v.parte)}</td><td>${esc(v.obs)}</td></tr>`;
    }).join('') : '<tr><td class="empty" colspan="8">Nenhuma venda neste mês (só compras).</td></tr>';
  }
  // mês a mês
  $('#tabela-meses tbody').innerHTML = meses.length ? meses.map((m) => {
    const c = db.compras.filter((x) => x.data.startsWith(m)).reduce((s, x) => s + x.qtd * x.valor, 0);
    const vs = db.vendas.filter((x) => x.data.startsWith(m));
    const r = vs.reduce((s, x) => s + x.qtd * x.valor, 0);
    const l = vs.reduce((s, x) => s + lucroVenda(x), 0);
    return `<tr class="${m === mesSel ? 'sel' : ''}" data-mes="${m}" title="Ver as vendas de ${nomeMes(m)}"><td><b>${nomeMes(m)}</b></td><td>${brl(c)}</td><td>${brl(r)}</td>
      <td class="${l >= 0 ? 'pos' : 'neg'}">${brl(l)}</td></tr>`;
  }).join('') : '<tr><td class="empty" colspan="4">Lance compras e vendas para ver os meses.</td></tr>';

  const custoDe = Object.fromEntries(linhas.map((l) => [l.p.id, l.custoAtual]));
  const estoqueMap = Object.fromEntries(linhas.map((l) => [l.p.id, l.estoque]));
  $('#tabela-produtos tbody').innerHTML = db.produtos.length ? db.produtos.map((p) => {
    const custo = custoDe[p.id] || 0, temPreco = p.preco != null, ganho = temPreco ? p.preco - custo : 0;
    const cls = temPreco && custo ? (ganho >= 0 ? 'pos' : 'neg') : '';
    return `<tr class="${editando.produtos === p.id ? 'editando' : ''}">
    <td>${esc(p.nome)}</td><td>${esc(p.sku)}</td>
    <td>${celulaEstoque(p.id, estoqueMap[p.id] || 0)}</td>
    <td>${temPreco ? brl(p.preco) : '<span class="muted">—</span>'}</td>
    <td>${custo ? brl(custo) : '<span class="muted">sem compras</span>'}</td>
    <td class="${cls}">${temPreco && custo ? brl(ganho) : '—'}</td>
    <td class="${cls}">${temPreco && custo && p.preco ? pct(ganho / p.preco) : '—'}</td>
    <td><button class="edit" data-edit="produtos:${p.id}">Editar</button><button class="del" data-del="produtos:${p.id}">Excluir</button></td></tr>`;
  }).join('')
    : '<tr><td class="empty" colspan="8">Nenhum produto.</td></tr>';

  const opcoes = db.produtos.map((p) => `<option value="${p.id}">${esc(p.nome)}</option>`).join('');
  document.querySelectorAll('select[name=produtoId]').forEach((s) => {
    const atual = s.value; s.innerHTML = opcoes; if (atual) s.value = atual;
  });

  // compras/vendas agrupadas por mês, com cabeçalho colorido e subtotal
  const tabelaMov = (nome, sel) => {
    const lista = [...db[nome]].sort((a, b) => b.data.localeCompare(a.data));
    const compra = nome === 'compras', cols = 9;
    const grupos = {};
    lista.forEach((m) => { (grupos[m.data.slice(0, 7)] = grupos[m.data.slice(0, 7)] || []).push(m); });
    let html = '';
    Object.keys(grupos).sort().reverse().forEach((ym) => {
      const g = grupos[ym];
      const lucroMes = compra ? '' : ` — lucro ${brl(g.reduce((s, m) => s + lucroVenda(m), 0))}`;
      html += `<tr class="mes-head"><td colspan="${cols}">${nomeMes(ym)} — ${g.length} lançamento(s) — total ${brl(g.reduce((s, m) => s + m.qtd * m.valor, 0))}${lucroMes}</td></tr>`;
      html += g.map((m) => `<tr class="${editando[nome] === m.id ? 'editando' : ''}">
        <td>${dataBR(m.data)}</td><td>${esc(nomeProduto(m.produtoId))}</td><td>${m.qtd}</td>
        <td>${brl(m.valor)}</td><td>${brl(m.qtd * m.valor)}</td>${compra ? `<td>${brl(precoSugerido(m.valor, m.mult))}</td>` : celulaLucro(m)}<td>${esc(m.parte)}</td><td>${esc(m.obs)}</td>
        <td><button class="edit" data-edit="${nome}:${m.id}">Editar</button><button class="del" data-del="${nome}:${m.id}">Excluir</button></td></tr>`).join('');
    });
    $(sel + ' tbody').innerHTML = html || `<tr><td class="empty" colspan="${cols}">Nenhum registro.</td></tr>`;
  };
  // lucro de uma venda; passando o mouse mostra o custo usado (PEPS)
  const celulaLucro = (v) => {
    const l = lucroVenda(v), pv = peps.venda[v.id];
    const dica = pv ? `Custo: ${fmtLotes(pv.partes)} = ${brl(pv.custo)}` : '';
    return `<td class="${l >= 0 ? 'pos' : 'neg'}" title="${dica}"><b>${brl(l)}</b></td>`;
  };
  tabelaMov('compras', '#tabela-compras');
  tabelaMov('vendas', '#tabela-vendas');
  renderEntregas();
  if (forms.vendas) atualizarInfoVenda();
}

// ---------- explicação dos cartões (botão "?") ----------
function ajudaCards(linhas, t) {
  const periodo = mesSel ? `em ${nomeMes(mesSel)}` : 'desde o início (todos os meses)';
  const linha = (a, b) => `<div><span>${a}</span><span>${b}</span></div>`;
  const total = (a, b) => `<div class="tot"><span>${a}</span><span>${b}</span></div>`;
  // mostra no máximo 6 produtos na conta; o resto vira "outros"
  const lista = (itens, fmt, resto) => {
    const vis = itens.slice(0, 6).map(fmt).join('');
    return vis + (itens.length > 6 ? linha(`+ ${itens.length - 6} outro(s) produto(s)`, resto(itens.slice(6))) : '');
  };

  const comEst = linhas.filter((l) => l.estoque > 0).sort((a, b) => b.estoque - a.estoque);
  const compras = db.compras.filter(doMes), vendas = db.vendas.filter(doMes);
  const vendidos = linhas.filter((l) => l.qtdVendida > 0).sort((a, b) => b.lucro - a.lucro);
  const custoVendido = t.receita - t.lucro;
  const valorVenda = comEst.filter((l) => l.p.preco != null).reduce((s, l) => s + l.estoque * l.p.preco, 0);
  const semPreco = comEst.filter((l) => l.p.preco == null).length;

  return [
    `<h4>Itens em estoque</h4>
     <p>Quantas unidades você tem guardadas <b>agora</b>, somando todos os produtos. Não muda com o mês escolhido.</p>
     <div class="calc">${comEst.length ? lista(comEst, (l) => linha(esc(l.p.nome), `${l.comprado} comprado(s) − ${l.vendidoTotal} vendido(s) = <b>${l.estoque}</b>`),
       (r) => `${r.reduce((s, l) => s + l.estoque, 0)}`) : linha('Nenhum produto com estoque', '')}
       ${total('Total', `${t.itensEstoque} un.`)}</div>
     <p class="nota">Conta: para cada produto, unidades compradas − unidades vendidas. Produtos esgotados não entram.</p>`,

    `<h4>Compras</h4>
     <p>Quanto você <b>gastou comprando mercadoria</b> ${periodo}.</p>
     <div class="calc">${linha('Compras lançadas', compras.length)}${linha('Unidades compradas', compras.reduce((s, c) => s + c.qtd, 0))}
       ${total('Total pago', brl(t.totalCompras))}</div>
     <p class="nota">Conta: soma de (quantidade × custo unitário) de cada compra da aba Compras.</p>`,

    `<h4>Receita</h4>
     <p>Quanto <b>entrou com as vendas</b> ${periodo}: o valor cobrado dos clientes, antes de tirar o custo.</p>
     <div class="calc">${linha('Vendas lançadas', vendas.length)}${linha('Unidades vendidas', vendas.reduce((s, v) => s + v.qtd, 0))}
       ${total('Total recebido', brl(t.receita))}</div>
     <p class="nota">Conta: soma de (quantidade × preço unitário) de cada venda da aba Vendas.</p>`,

    `<h4>Lucro estimado</h4>
     <p>Quanto <b>sobrou das vendas</b> ${periodo} depois de descontar quanto você pagou pelos itens vendidos.</p>
     <div class="calc">${linha('Receita', brl(t.receita))}${linha('− Custo dos itens vendidos', brl(custoVendido))}
       ${total('= Lucro', brl(t.lucro))}</div>
     ${vendidos.length ? `<div class="calc">${lista(vendidos, (l) => linha(esc(l.p.nome), `${brl(l.receita)} − (${fmtLotes(l.partesVendidas)}) = <b>${brl(l.lucro)}</b>`),
       (r) => brl(r.reduce((s, l) => s + l.lucro, 0)))}</div>` : ''}
     <p class="nota">Custo dos itens vendidos = o que você pagou por <b>cada unidade</b> vendida, sem média:
       a primeira unidade comprada é a primeira vendida. Ex.: comprou 2 a R$ 200 e depois 2 a R$ 125;
       as 2 primeiras vendas custam R$ 200 cada e as seguintes, R$ 125.
       Não é "Receita − Compras": o que você comprou e ainda não vendeu continua no estoque (veja "Valor em estoque").
       Também não desconta outras despesas, como frete ou taxa de cartão.</p>`,

    `<h4>Valor em estoque (custo)</h4>
     <p>Quanto <b>dinheiro está parado em mercadoria</b>: o que você pagou pelos itens que ainda tem. Não muda com o mês escolhido.</p>
     <div class="calc">${comEst.length ? lista(comEst, (l) => linha(esc(l.p.nome), `${fmtLotes(l.lotes) || '—'} = <b>${brl(l.valorEstoque)}</b>`),
       (r) => brl(r.reduce((s, l) => s + l.valorEstoque, 0))) : linha('Nenhum produto com estoque', '')}
       ${total('Total', brl(t.valorEstoque))}</div>
     ${valorVenda ? `<p>Se vender tudo pelo preço cadastrado, você recebe cerca de <b>${brl(valorVenda)}</b>${semPreco ? ` (fora ${semPreco} produto(s) sem preço de venda)` : ''}.</p>` : ''}
     <p class="nota">Conta: para cada produto, as unidades que sobraram de cada compra × o custo daquela compra.
       As vendas consomem primeiro as compras mais antigas, então o que sobra são as compras mais recentes.</p>`,
  ];
}

// abre/fecha a explicação; clicar fora ou apertar Esc fecha
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.ajuda-btn');
  if (btn) {
    const card = btn.closest('.card'), abrir = !card.classList.contains('aberto');
    document.querySelectorAll('.card.aberto').forEach((c) => c.classList.remove('aberto'));
    if (abrir) card.classList.add('aberto');
    return;
  }
  if (!e.target.closest('.ajuda-pop')) document.querySelectorAll('.card.aberto').forEach((c) => c.classList.remove('aberto'));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll('.card.aberto').forEach((c) => c.classList.remove('aberto'));
});

// célula "Estoque" da aba Produtos: quantidade + reservado/livre quando há entregas agendadas
function celulaEstoque(produtoId, est) {
  const res = (db.entregas || []).filter((x) => x.produtoId === produtoId).reduce((s, x) => s + x.qtd, 0);
  const principal = est <= 0 ? `<span class="est-zero">${est < 0 ? est + ' un.' : 'Esgotado'}</span>` : `<span class="est">${est} un.</span>`;
  return principal + (res ? `<span class="est-sub">${res} reservado(s) · ${est - res} livre(s)</span>` : '');
}

// clique num mês (botões do topo ou linha da tabela "Mês a mês"): mostra as vendas do mês primeiro
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-mes]');
  if (!el) return;
  selecionarMes(el.dataset.mes);
});
function selecionarMes(m) {
  mesSel = m; render();
  if (!mesSel) return;
  // as vendas do mês ficam logo abaixo do gráfico; rola até elas se estiverem fora da tela
  const topo = $('#vendas-mes').getBoundingClientRect().top;
  if (topo < 0 || topo > window.innerHeight * 0.7) window.scrollTo({ top: topo + window.scrollY - 12, behavior: 'smooth' });
}

// ---------- eventos ----------
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('nav button, .tab').forEach((e) => e.classList.remove('active'));
  b.classList.add('active');
  $('#' + b.dataset.tab).classList.add('active');
  if (b.dataset.tab === 'resumo') renderGrafico(); // recalcula a largura ao voltar para a aba
}));

// id do registro em edição em cada formulário (null = novo registro)
const editando = { produtos: null, compras: null, vendas: null, entregas: null };
const forms = {};
const TITULO_EDICAO = { produtos: 'Editar produto', compras: 'Editar compra', vendas: 'Editar venda', entregas: 'Editar agendamento' };

function prepararForm(sel, tabela) {
  const form = $(sel);
  forms[tabela] = form;
  form.dataset.textoSalvar = form.querySelector('button[type=submit]').textContent;
  form.dataset.titulo = form.previousElementSibling.textContent;
  form.querySelector('.cancelar').addEventListener('click', () => cancelarEdicao(tabela));
  return form;
}

const formProduto = prepararForm('#form-produto', 'produtos');
formProduto.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(formProduto);
  const preco = f.get('preco');
  const p = { nome: f.get('nome').trim(), sku: f.get('sku').trim(), preco: preco === '' ? null : parseFloat(preco) };
  if (!p.nome) return;
  const id = editando.produtos;
  if (id) {
    editando.produtos = null;
    await atualizar('produtos', id, p);
    cancelarEdicao('produtos');
  } else {
    await inserir('produtos', p);
    formProduto.reset();
  }
});

function cancelarEdicao(tabela) {
  const form = forms[tabela];
  editando[tabela] = null;
  form.reset(); if (form.data) form.data.value = hoje();
  if (tabela === 'vendas' || tabela === 'entregas') sugerirPreco(tabela);
  if (tabela === 'compras') prepararCompra();
  if (tabela === 'entregas') atualizarInfoEntrega();
  form.querySelector('button[type=submit]').textContent = form.dataset.textoSalvar;
  form.querySelector('.cancelar').hidden = true;
  form.classList.remove('editando');
  form.previousElementSibling.textContent = form.dataset.titulo;
  render();
}

function iniciarEdicao(tabela, id) {
  const m = db[tabela].find((x) => x.id === id);
  if (!m) return;
  const form = forms[tabela];
  editando[tabela] = id;
  if (tabela === 'produtos') {
    form.nome.value = m.nome;
    form.sku.value = m.sku || '';
    form.preco.value = m.preco ?? '';
  } else {
    form.data.value = m.data;
    form.produtoId.value = m.produtoId;
    form.qtd.value = m.qtd;
    form.valor.value = m.valor;
    form.parte.value = m.parte || '';
    form.obs.value = m.obs || '';
    if (tabela === 'compras') {
      form.mult.value = m.mult ?? db.config.multiplicador;
      form.aplicarPreco.checked = false; // editar compra antiga não mexe no preço sem você marcar
      atualizarSugestao();
    }
    if (tabela === 'entregas') {
      form.tipo.value = m.tipo;
      form.hora.value = m.hora || '';
      form.contato.value = m.contato || '';
      form.local.value = m.local || '';
      atualizarInfoEntrega();
    }
  }
  form.querySelector('button[type=submit]').textContent = 'Salvar alteração';
  form.querySelector('.cancelar').hidden = false;
  form.classList.add('editando');
  form.previousElementSibling.textContent = TITULO_EDICAO[tabela];
  render();
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  (tabela === 'produtos' ? form.nome : form.qtd).focus();
}

function formMov(sel, tabela) {
  const form = prepararForm(sel, tabela);
  form.data.value = hoje();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const m = {
      produto_id: f.get('produtoId'), data: f.get('data'),
      qtd: parseInt(f.get('qtd'), 10), valor: parseFloat(f.get('valor')),
      parte: f.get('parte').trim(), obs: f.get('obs').trim(),
    };
    if (!m.produto_id) return alert('Cadastre um produto primeiro.');
    if (tabela === 'compras') {
      m.mult = parseFloat(f.get('mult'));
      if (form.aplicarPreco.checked) {
        const p = db.produtos.find((x) => x.id === m.produto_id);
        if (p) p.preco = precoSugerido(m.valor, m.mult);
      }
    }
    const id = editando[tabela];
    if (tabela === 'vendas') {
      // na edição, a quantidade antiga desta venda volta ao estoque antes de checar
      const antiga = id && db.vendas.find((v) => v.id === id);
      const disponivel = estoqueDe(m.produto_id) + (antiga && antiga.produtoId === m.produto_id ? antiga.qtd : 0);
      if (m.qtd > disponivel && !confirm('Estoque insuficiente para esta venda. Registrar mesmo assim?')) return;
    }
    if (id) {
      const { produto_id, ...resto } = m;
      editando[tabela] = null;
      await atualizar(tabela, id, { ...resto, produtoId: produto_id });
      cancelarEdicao(tabela);
    } else {
      await inserir(tabela, m);
      form.reset(); form.data.value = hoje();
      if (tabela === 'vendas') sugerirPreco();
      if (tabela === 'compras') prepararCompra();
    }
  });
}
formMov('#form-compra', 'compras');
formMov('#form-venda', 'vendas');

// ---------- sugestão de preço na compra ----------
const precoSugerido = (custo, mult) => Math.round(custo * (mult || db.config.multiplicador || MULT_PADRAO) * 100) / 100;
const numBR = (n) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function atualizarSugestao() {
  const form = forms.compras;
  const custo = parseFloat(form.valor.value), mult = parseFloat(form.mult.value);
  const p = db.produtos.find((x) => x.id === form.produtoId.value);
  const atual = p && p.preco != null ? `Preço atual do produto: ${brl(p.preco)}` : 'Produto ainda sem preço de venda';
  if (!(custo >= 0) || !(mult > 0)) {
    $('#sugestao-compra').innerHTML = `Preço sugerido de venda: <span class="valor-sug">—</span><span class="det">informe o custo unitário · ${atual}</span>`;
    return;
  }
  const sug = precoSugerido(custo, mult);
  $('#sugestao-compra').innerHTML = `Preço sugerido de venda:<span class="valor-sug">${brl(sug)}</span>`
    + `<span class="det">${brl(custo)} × ${numBR(mult)} · ${atual}</span>`;
}
// depois de limpar o formulário: volta o multiplicador padrão e marca "usar como preço"
function prepararCompra() {
  const form = forms.compras;
  form.mult.value = db.config.multiplicador;
  form.aplicarPreco.checked = true;
  atualizarSugestao();
}
['valor', 'mult', 'produtoId'].forEach((n) => forms.compras[n].addEventListener('input', atualizarSugestao));
forms.compras.produtoId.addEventListener('change', atualizarSugestao);
// o multiplicador digitado vira o novo padrão das próximas compras
forms.compras.mult.addEventListener('change', () => {
  const v = parseFloat(forms.compras.mult.value);
  if (v > 0 && !editando.compras) { db.config.multiplicador = v; salvar(); }
});

// preenche o preço da venda com o preço cadastrado do produto (só em venda nova)
function sugerirPreco(tabela = 'vendas') {
  const form = forms[tabela];
  if (!form || editando[tabela]) return;
  const p = db.produtos.find((x) => x.id === form.produtoId.value);
  if (p && p.preco != null) form.valor.value = p.preco;
}
forms.vendas.produtoId.addEventListener('change', () => { if (!editando.vendas) { forms.vendas.valor.value = ''; sugerirPreco(); } atualizarInfoVenda(); });
document.querySelector('nav [data-tab=vendas]').addEventListener('click', () => { if (!forms.vendas.valor.value) sugerirPreco(); atualizarInfoVenda(); });
forms.vendas.qtd.addEventListener('input', () => atualizarInfoVenda());

// mostra quanto tem em estoque do produto escolhido na venda
function atualizarInfoVenda() {
  const form = forms.vendas, pid = form.produtoId.value;
  if (!pid) { $('#info-venda').textContent = ''; return; }
  // na edição, a quantidade desta venda ainda está descontada; soma de volta para mostrar o disponível real
  const antiga = editando.vendas && db.vendas.find((v) => v.id === editando.vendas);
  const est = estoqueDe(pid) + (antiga && antiga.produtoId === pid ? antiga.qtd : 0);
  const res = (db.entregas || []).filter((x) => x.produtoId === pid).reduce((s, x) => s + x.qtd, 0);
  const qtd = parseInt(form.qtd.value, 10) || 0;
  $('#info-venda').innerHTML = `Em estoque: <b>${est} un.</b>`
    + (res ? ` · ${res} reservado(s) para entregas · livre: <b>${est - res} un.</b>` : '')
    + (qtd > est ? ' <span class="alerta">— estoque insuficiente para esta venda</span>' : '');
}

document.addEventListener('click', async (e) => {
  const d = e.target.dataset.del;
  if (!d) return;
  const [tabela, id] = d.split(':');
  const msg = tabela === 'produtos' ? 'Excluir produto e todas as compras, vendas e entregas dele?'
    : tabela === 'entregas' ? 'Excluir este agendamento? (use quando a venda não vai mais acontecer)' : 'Excluir este registro?';
  if (!confirm(msg)) return;
  await apagar(tabela, id);
  // se o registro (ou o produto dele) estava em edição e sumiu, sai do modo edição
  for (const t of ['produtos', 'compras', 'vendas', 'entregas']) {
    if (editando[t] && !db[t].some((x) => x.id === editando[t])) cancelarEdicao(t);
  }
});

document.addEventListener('click', (e) => {
  const d = e.target.dataset.edit;
  if (!d) return;
  const [tabela, id] = d.split(':');
  iniciarEdicao(tabela, id);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  for (const t of ['produtos', 'compras', 'vendas', 'entregas']) if (editando[t]) cancelarEdicao(t);
});

// ---------- entregas / retiradas ----------
const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaSemana = (iso) => DIAS_SEMANA[new Date(iso + 'T12:00').getDay()];
const reservado = (produtoId, ignorar) => db.entregas
  .filter((x) => x.produtoId === produtoId && x.id !== ignorar).reduce((s, x) => s + x.qtd, 0);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

function renderEntregas() {
  const h = hoje(), am = amanha();
  const lista = [...db.entregas].sort((a, b) => (a.data + (a.hora || '99')).localeCompare(b.data + (b.hora || '99')));
  const grupos = [
    ['atrasado', '⚠️ Atrasadas', lista.filter((x) => x.data < h)],
    ['hoje', `📅 Hoje — ${dataBR(h)}`, lista.filter((x) => x.data === h)],
    ['amanha', `Amanhã — ${dataBR(am)}`, lista.filter((x) => x.data === am)],
    ['depois', 'Próximos dias', lista.filter((x) => x.data > am)],
  ].filter((g) => g[2].length);

  const urgentes = lista.filter((x) => x.data <= h).length;
  $('#badge-entregas').hidden = !urgentes;
  $('#badge-entregas').textContent = urgentes;

  $('#lista-entregas').innerHTML = grupos.length ? grupos.map(([cls, titulo, itens]) => `
    <div class="grupo-ent ${cls}"><h3>${titulo}<span class="qtd">${itens.length}</span></h3>
    <div class="cards-ent">${itens.map((x) => {
      const fone = (x.contato || '').replace(/\D/g, '');
      const zap = fone ? `https://wa.me/${fone.length <= 11 ? '55' + fone : fone}` : '';
      return `<div class="ent ${editando.entregas === x.id ? 'editando' : ''}">
        <div class="ent-topo"><span class="tag ${x.tipo}">${x.tipo === 'entrega' ? '🚚 Entrega' : '🏬 Retirada'}</span>
          <span class="ent-quando">${cls === 'depois' || cls === 'atrasado' ? `${diaSemana(x.data)}, ${dataBR(x.data)}` : ''}${x.hora ? ` às ${x.hora}` : ''}</span></div>
        <div class="ent-cliente">${esc(x.parte)}</div>
        <div class="ent-linha">${x.qtd}× ${esc(nomeProduto(x.produtoId))} — <b>${brl(x.qtd * x.valor)}</b>${x.qtd > 1 ? ` <span class="muted">(${brl(x.valor)} cada)</span>` : ''}</div>
        ${x.local ? `<div class="ent-linha sub">📍 ${esc(x.local)}</div>` : ''}
        ${x.contato ? `<div class="ent-linha sub">📞 ${esc(x.contato)}${zap ? ` · <a class="zap" href="${zap}" target="_blank" rel="noopener">abrir WhatsApp</a>` : ''}</div>` : ''}
        ${x.obs ? `<div class="ent-linha sub">📝 ${esc(x.obs)}</div>` : ''}
        <div class="ent-acoes">
          <button class="concluir" data-concluir="${x.id}">✔ Virar venda</button>
          <button class="edit" data-edit="entregas:${x.id}">Editar</button>
          <button class="del" data-del="entregas:${x.id}">Excluir</button>
        </div></div>`;
    }).join('')}</div></div>`).join('')
    : '<div class="vazio-ent">Nenhuma entrega ou retirada agendada.</div>';
}

// mostra estoque disponível (descontando o que já está reservado em outros agendamentos)
function atualizarInfoEntrega() {
  const form = forms.entregas;
  form.querySelector('.campo-local').hidden = form.tipo.value !== 'entrega';
  const pid = form.produtoId.value;
  if (!pid) { $('#info-entrega').textContent = ''; return; }
  const est = estoqueDe(pid), res = reservado(pid, editando.entregas), livre = est - res;
  const qtd = parseInt(form.qtd.value, 10) || 0;
  $('#info-entrega').innerHTML = `Estoque: ${est} un. · reservado em outros agendamentos: ${res} un. · livre: <b>${livre} un.</b>`
    + (qtd > livre ? ' <span class="alerta">— não há estoque livre suficiente para este agendamento</span>' : '');
}

const formEntrega = prepararForm('#form-entrega', 'entregas');
formEntrega.data.value = hoje();
['produtoId', 'qtd', 'tipo'].forEach((n) => formEntrega[n].addEventListener('input', atualizarInfoEntrega));
formEntrega.produtoId.addEventListener('change', () => {
  if (!editando.entregas) { formEntrega.valor.value = ''; sugerirPreco('entregas'); }
  atualizarInfoEntrega();
});
document.querySelector('nav [data-tab=entregas]').addEventListener('click', () => {
  if (!formEntrega.valor.value) sugerirPreco('entregas');
  atualizarInfoEntrega();
});
formEntrega.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(formEntrega);
  const x = {
    tipo: f.get('tipo'), data: f.get('data'), hora: f.get('hora'),
    parte: f.get('parte').trim(), contato: f.get('contato').trim(),
    produto_id: f.get('produtoId'), qtd: parseInt(f.get('qtd'), 10), valor: parseFloat(f.get('valor')),
    local: f.get('tipo') === 'entrega' ? f.get('local').trim() : '', obs: f.get('obs').trim(),
  };
  if (!x.produto_id) return alert('Cadastre um produto primeiro.');
  const id = editando.entregas;
  const livre = estoqueDe(x.produto_id) - reservado(x.produto_id, id);
  if (x.qtd > livre && !confirm(`Só há ${Math.max(livre, 0)} un. livres desse produto (contando outros agendamentos). Agendar mesmo assim?`)) return;
  if (id) {
    const { produto_id, ...resto } = x;
    editando.entregas = null;
    await atualizar('entregas', id, { ...resto, produtoId: produto_id });
    cancelarEdicao('entregas');
    toast('Agendamento atualizado.');
  } else {
    await inserir('entregas', x);
    formEntrega.reset(); formEntrega.data.value = hoje();
    sugerirPreco('entregas'); atualizarInfoEntrega();
    toast(`${x.tipo === 'entrega' ? 'Entrega' : 'Retirada'} agendada para ${dataBR(x.data)}.`);
  }
});

// "Virar venda": registra a venda (data de hoje) e tira o agendamento da lista
document.addEventListener('click', async (e) => {
  const id = e.target.dataset.concluir;
  if (!id) return;
  const x = db.entregas.find((v) => v.id === id);
  if (!x) return;
  const txt = `Registrar a venda?\n\n${x.qtd}× ${nomeProduto(x.produtoId)} para ${x.parte}\nTotal: ${brl(x.qtd * x.valor)}\nData da venda: hoje (${dataBR(hoje())})`;
  if (!confirm(txt)) return;
  if (x.qtd > estoqueDe(x.produtoId) && !confirm('Estoque insuficiente para esta venda. Registrar mesmo assim?')) return;
  const obs = [`${x.tipo === 'entrega' ? 'Entrega' : 'Retirada'} agendada p/ ${dataBR(x.data)}`, x.obs].filter(Boolean).join(' · ');
  if (editando.entregas === id) cancelarEdicao('entregas');
  await inserir('vendas', { produto_id: x.produtoId, data: hoje(), qtd: x.qtd, valor: x.valor, parte: x.parte, obs });
  await apagar('entregas', id);
  toast(`Venda registrada: ${x.parte} — ${brl(x.qtd * x.valor)}. Já está na aba Vendas.`);
});

function baixar(nome, conteudo, tipo) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  a.download = nome; a.click(); URL.revokeObjectURL(a.href);
}
$('#exportar-json').addEventListener('click', () =>
  baixar('backup-vendas.json', JSON.stringify({ ...db, exportadoEm: new Date().toISOString() }, null, 2), 'application/json'));
$('#importar-json').addEventListener('change', async (e) => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!d.produtos || !d.compras || !d.vendas) throw new Error();
    const quando = d.exportadoEm ? ` (salvo em ${new Date(d.exportadoEm).toLocaleString('pt-BR')})` : '';
    const vazio = !db.produtos.length && !db.compras.length && !db.vendas.length;
    if (vazio || confirm(`SUBSTITUIR todos os dados deste computador pelos do backup${quando}?\n\n`
      + 'Use esta opção para trazer os dados de outro computador.\n'
      + 'OK = substituir · Cancelar = ver outras opções')) {
      if (!vazio && !confirm('Tem certeza? Os dados atuais deste computador serão apagados e trocados pelos do backup.')) return;
      db = d; normalizar(); salvar(); mesSel = ''; render(); prepararCompra();
      toast(`Backup restaurado${quando}.`);
    } else if (confirm('Então ADICIONAR os dados do backup aos atuais (nada é apagado)?')) {
      await importarDados(d);
    }
  } catch (err) { if (!err.message || err.message === '') alert('Arquivo de backup inválido.'); }
  e.target.value = '';
});
$('#exportar-csv').addEventListener('click', () => {
  const csv = ['Data;Produto;Qtd;Preço unitário;Total;Cliente;Obs',
    ...db.vendas.map((v) => [dataBR(v.data), nomeProduto(v.produtoId), v.qtd,
      v.valor.toFixed(2).replace('.', ','), (v.qtd * v.valor).toFixed(2).replace('.', ','), v.parte, v.obs]
      .map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';'))].join('\n');
  baixar('vendas.csv', '﻿' + csv, 'text/csv;charset=utf-8');
});

carregar();
