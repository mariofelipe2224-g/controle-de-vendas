// ---------- Nuvem (Supabase) ----------
// Com config.js preenchido, os dados ficam salvos na nuvem e aparecem em qualquer computador
// depois do login. Sem config.js, o site funciona só neste navegador (localStorage).
//
// A tela nunca espera a nuvem: os dados deste navegador aparecem na hora e a nuvem conecta depois.
// Toda chamada tem limite de tempo; se a nuvem não responder (sem internet ou projeto do Supabase
// pausado por falta de uso), aparece um aviso com o botão "Tentar de novo".
window.nuvem = (() => {
  const URL_SB = window.SUPABASE_URL, CHAVE = window.SUPABASE_ANON_KEY;
  if (!URL_SB || !CHAVE) return null;

  const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.min.js';
  const TABELA = 'controle_dados';
  const LIMITE = 15000; // ms de espera por resposta
  let sb = null, usuario = null, versao = 0, timer = null, salvando = false, pendente = false;
  let conectando = false, falhou = false, ultimaTentativa = 0;

  const el = (s) => document.querySelector(s);
  const status = (txt, tipo = '') => { const s = el('#nuvem-status'); s.textContent = txt; s.className = tipo; };
  const msgLogin = (txt) => { el('#login-msg').textContent = txt; };
  const mostrarLogin = (sim) => { el('#login').hidden = !sim; if (sim) el('#form-login').email.focus(); };

  // espera no máximo LIMITE; depois desiste com erro "tempo"
  const comLimite = (promessa) => Promise.race([
    promessa,
    new Promise((_, rej) => setTimeout(() => rej(new Error('tempo')), LIMITE)),
  ]);

  function carregarBiblioteca() {
    if (window.supabase) return Promise.resolve();
    return comLimite(new Promise((ok, erro) => {
      const s = document.createElement('script');
      s.src = LIB; s.onload = ok; s.onerror = () => erro(new Error('biblioteca'));
      document.head.appendChild(s);
    }));
  }

  function traduzir(err) {
    const m = (err && err.message) || '';
    if (/invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/email not confirmed/i.test(m)) return 'Confirme o e-mail (veja sua caixa de entrada e o spam) e tente de novo.';
    if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem conta. Clique em Entrar.';
    if (/password/i.test(m) && /6|short|weak/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.';
    if (m === 'tempo' || /fetch|network|biblioteca/i.test(m)) return 'A nuvem não respondeu. Veja o aviso no topo da página.';
    return m || 'Não foi possível concluir.';
  }

  // aviso no topo quando a nuvem não está conectada
  function aviso(html) {
    const a = el('#aviso-nuvem');
    a.hidden = !html;
    a.innerHTML = html || '';
  }

  function falha(err) {
    console.error('Nuvem:', err);
    falhou = true; conectando = false;
    el('#nuvem').hidden = false;
    el('#nuvem-tentar').hidden = false;
    status('Sem conexão com a nuvem', 'erro');
    const semInternet = navigator.onLine === false;
    aviso(`<b>⚠️ Não consegui conectar à nuvem.</b> Os dados na tela são os que estão guardados neste navegador e
      <b>o que você lançar agora não vai para a nuvem</b> até conectar.<br>
      ${semInternet ? 'Parece que você está sem internet.'
        : 'Se o site ficou alguns dias sem uso, o Supabase pode ter <b>pausado o projeto</b>: entre em '
          + '<a href="https://supabase.com/dashboard/projects" target="_blank" rel="noopener">supabase.com/dashboard</a>, '
          + 'abra o projeto e clique em <b>Restore project</b> (leva 1–2 minutos).'}
      <button type="button" class="aviso-btn" data-nuvem-tentar>Tentar de novo</button>`);
  }

  function conectado() {
    falhou = false;
    el('#nuvem-tentar').hidden = true;
    aviso('');
  }

  // coloca na tela os dados que vieram da nuvem
  function aplicar(linha) {
    versao = linha.versao;
    db = linha.dados && linha.dados.produtos ? linha.dados : { produtos: [], compras: [], vendas: [], entregas: [], config: {} };
    normalizar();
    localStorage.setItem(LOCAL_KEY, JSON.stringify(db));
    render(); prepararCompra();
    procurarRecuperaveis();
    status('Salvo na nuvem ✓', 'ok');
  }

  function temForaDaNuvem(local, nuvem) {
    return ['produtos', 'compras', 'vendas', 'entregas'].some((t) => {
      const ids = new Set((nuvem[t] || []).map((x) => x.id));
      return (local[t] || []).some((x) => !ids.has(x.id));
    });
  }

  async function entrou(user) {
    usuario = user;
    mostrarLogin(false);
    el('#nuvem').hidden = false;
    el('#nuvem-email').textContent = user.email;
    status('Carregando…');
    let resp;
    try { resp = await comLimite(sb.from(TABELA).select('dados, versao').maybeSingle()); } catch (e) { return falha(e); }
    if (resp.error) return falha(resp.error);
    const data = resp.data;

    if (!data) {
      // primeira vez nesta conta: envia o que já existe neste computador
      let r2;
      try { r2 = await comLimite(sb.from(TABELA).insert({ dados: db, versao: 1 })); } catch (e) { return falha(e); }
      if (r2.error) return falha(r2.error);
      versao = 1;
      conectado();
      procurarRecuperaveis();
      status('Salvo na nuvem ✓', 'ok');
      if (db.produtos.length) toast('Os dados deste computador foram enviados para a nuvem.');
      return;
    }
    // a nuvem manda; se este navegador tem lançamentos que não estão na nuvem (ex.: lançados enquanto
    // a nuvem estava fora), guarda uma cópia e o painel "recuperar" oferece trazê-los de volta
    if (temForaDaNuvem(db, data.dados || {})) {
      localStorage.setItem(`${LOCAL_KEY}-antes-da-nuvem-${Date.now()}`, JSON.stringify(db));
    }
    conectado();
    aplicar(data);
  }

  // abre a conexão: carrega a biblioteca, recupera a sessão salva e os dados
  async function conectar() {
    if (conectando) return;
    conectando = true; ultimaTentativa = Date.now();
    el('#nuvem').hidden = false;
    el('#nuvem-tentar').hidden = true;
    status('Conectando à nuvem…');
    try {
      await carregarBiblioteca();
      if (!sb) sb = window.supabase.createClient(URL_SB, CHAVE);
      const { data: { session } } = await comLimite(sb.auth.getSession());
      conectando = false;
      if (session) return entrou(session.user);
      conectado();
      status('Não conectado');
      mostrarLogin(true);
    } catch (e) {
      falha(e);
    }
  }

  // chamado a cada alteração (salvar() do app.js); junta alterações seguidas em um envio só
  function agendar() {
    if (!usuario || falhou) return;
    pendente = true;
    status('Salvando…');
    clearTimeout(timer);
    timer = setTimeout(enviar, 400);
  }

  async function enviar() {
    if (!usuario || !pendente) return;
    if (salvando) { timer = setTimeout(enviar, 400); return; }
    salvando = true; pendente = false;
    let resp;
    try {
      resp = await comLimite(sb.from(TABELA)
        .update({ dados: db, versao: versao + 1, atualizado_em: new Date().toISOString() })
        .eq('user_id', usuario.id).eq('versao', versao).select('versao'));
    } catch (e) { resp = { error: e }; }
    salvando = false;
    if (resp.error) {
      console.error(resp.error);
      pendente = true;
      el('#nuvem-tentar').hidden = false;
      return status('Sem conexão: não salvo na nuvem', 'erro');
    }
    if (!resp.data.length) {
      // outro computador salvou antes: carrega a versão mais nova
      localStorage.setItem(`${LOCAL_KEY}-conflito-${Date.now()}`, JSON.stringify(db));
      alert('Os dados foram alterados em outro computador ao mesmo tempo.\n'
        + 'Vou carregar a versão mais nova. Confira se o seu último lançamento aparece e, se não, lance de novo.');
      return recarregar();
    }
    versao = resp.data[0].versao;
    el('#nuvem-tentar').hidden = true;
    if (pendente) { timer = setTimeout(enviar, 0); status('Salvando…'); } else status('Salvo na nuvem ✓', 'ok');
  }

  async function recarregar(msg) {
    try {
      const { data, error } = await comLimite(sb.from(TABELA).select('dados, versao').maybeSingle());
      if (error || !data) return;
      aplicar(data);
      if (msg) toast(msg);
    } catch (e) { console.error(e); }
  }

  // ao voltar para a janela: tenta reconectar se tinha falhado, envia o que ficou pendente
  // e busca o que foi lançado em outro computador
  async function verificar() {
    if (falhou || (!usuario && !sb)) {
      if (!conectando && Date.now() - ultimaTentativa > 20000) conectar();
      return;
    }
    if (!usuario) return;
    if (pendente && !salvando) return enviar();
    if (salvando) return;
    try {
      const { data } = await comLimite(sb.from(TABELA).select('versao').maybeSingle());
      if (data && data.versao > versao) recarregar('Dados atualizados com o que foi lançado em outro computador.');
    } catch (e) { console.error(e); }
  }

  function tentarDeNovo() {
    if (usuario && pendente && !falhou) return enviar();
    conectar();
  }

  function iniciar() {
    window.addEventListener('focus', verificar);
    window.addEventListener('online', verificar);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) verificar(); });
    window.addEventListener('beforeunload', (e) => { if (pendente || salvando) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-nuvem-tentar]')) tentarDeNovo(); });

    const form = el('#form-login');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      msgLogin('Entrando…');
      try {
        const { data, error } = await comLimite(sb.auth.signInWithPassword({ email: form.email.value.trim(), password: form.senha.value }));
        if (error) return msgLogin(traduzir(error));
        msgLogin(''); form.senha.value = '';
        entrou(data.user);
      } catch (err) { msgLogin(traduzir(err)); }
    });
    el('#criar-conta').addEventListener('click', async () => {
      if (!form.reportValidity()) return;
      msgLogin('Criando conta…');
      try {
        const { data, error } = await comLimite(sb.auth.signUp({ email: form.email.value.trim(), password: form.senha.value }));
        if (error) return msgLogin(traduzir(error));
        if (data.session) { msgLogin(''); form.senha.value = ''; return entrou(data.user); }
        msgLogin('Conta criada! Abra o e-mail de confirmação que o Supabase enviou e depois clique em Entrar.');
      } catch (err) { msgLogin(traduzir(err)); }
    });
    el('#sair').addEventListener('click', async () => {
      if ((pendente || salvando) && !confirm('Ainda há alterações sendo salvas. Sair mesmo assim?')) return;
      try { await comLimite(sb.auth.signOut()); } catch (e) { console.error(e); }
      usuario = null;
      el('#nuvem-email').textContent = '';
      status('Não conectado');
      mostrarLogin(true);
    });

    conectar(); // não espera: a tela já mostra os dados deste navegador
  }

  return { iniciar, agendar };
})();
