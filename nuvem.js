// ---------- Nuvem (Supabase) ----------
// Com config.js preenchido, os dados ficam salvos na nuvem e aparecem em qualquer computador
// depois do login. Sem config.js, o site funciona só neste navegador (localStorage).
window.nuvem = (() => {
  const URL_SB = window.SUPABASE_URL, CHAVE = window.SUPABASE_ANON_KEY;
  if (!URL_SB || !CHAVE || !window.supabase) return null;

  const sb = window.supabase.createClient(URL_SB, CHAVE);
  const TABELA = 'controle_dados';
  let usuario = null, versao = 0, timer = null, salvando = false, pendente = false;

  const el = (s) => document.querySelector(s);
  const status = (txt, tipo = '') => { const s = el('#nuvem-status'); s.textContent = txt; s.className = tipo; };
  const msgLogin = (txt) => { el('#login-msg').textContent = txt; };
  const mostrarLogin = (sim) => { el('#login').hidden = !sim; if (sim) el('#form-login').email.focus(); };

  function traduzir(err) {
    const m = (err && err.message) || '';
    if (/invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/email not confirmed/i.test(m)) return 'Confirme o e-mail (veja sua caixa de entrada e o spam) e tente de novo.';
    if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem conta. Clique em Entrar.';
    if (/password/i.test(m) && /6|short|weak/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.';
    if (/fetch|network/i.test(m)) return 'Sem conexão com a internet.';
    return m || 'Não foi possível concluir.';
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

  async function entrou(user) {
    usuario = user;
    mostrarLogin(false);
    el('#nuvem').hidden = false;
    el('#nuvem-email').textContent = user.email;
    status('Carregando…');
    const { data, error } = await sb.from(TABELA).select('dados, versao').maybeSingle();
    if (error) { console.error(error); return status('Erro ao carregar da nuvem', 'erro'); }

    if (!data) {
      // primeira vez nesta conta: envia o que já existe neste computador
      const { error: e2 } = await sb.from(TABELA).insert({ dados: db, versao: 1 });
      if (e2) { console.error(e2); return status('Erro ao salvar na nuvem', 'erro'); }
      versao = 1;
      procurarRecuperaveis();
      status('Salvo na nuvem ✓', 'ok');
      if (db.produtos.length) toast('Os dados deste computador foram enviados para a nuvem.');
      return;
    }
    // a nuvem manda; se este navegador tem lançamentos que não estão na nuvem, guarda uma cópia
    // (sem apagar cópias anteriores) e o painel "recuperar" oferece trazê-los de volta
    if (temForaDaNuvem(db, data.dados || {})) {
      localStorage.setItem(`${LOCAL_KEY}-antes-da-nuvem-${Date.now()}`, JSON.stringify(db));
    }
    aplicar(data);
  }

  function temForaDaNuvem(local, nuvem) {
    return ['produtos', 'compras', 'vendas', 'entregas'].some((t) => {
      const ids = new Set((nuvem[t] || []).map((x) => x.id));
      return (local[t] || []).some((x) => !ids.has(x.id));
    });
  }

  // chamado a cada alteração (salvar() do app.js); junta alterações seguidas em um envio só
  function agendar() {
    if (!usuario) return;
    pendente = true;
    status('Salvando…');
    clearTimeout(timer);
    timer = setTimeout(enviar, 400);
  }

  async function enviar() {
    if (!usuario || !pendente) return;
    if (salvando) { timer = setTimeout(enviar, 400); return; }
    salvando = true; pendente = false;
    const { data, error } = await sb.from(TABELA)
      .update({ dados: db, versao: versao + 1, atualizado_em: new Date().toISOString() })
      .eq('user_id', usuario.id).eq('versao', versao).select('versao');
    salvando = false;
    if (error) {
      console.error(error);
      pendente = true;
      return status('Sem conexão: não salvo na nuvem', 'erro');
    }
    if (!data.length) {
      // outro computador salvou antes: carrega a versão mais nova
      localStorage.setItem(`${LOCAL_KEY}-conflito-${Date.now()}`, JSON.stringify(db));
      alert('Os dados foram alterados em outro computador ao mesmo tempo.\n'
        + 'Vou carregar a versão mais nova. Confira se o seu último lançamento aparece e, se não, lance de novo.');
      return recarregar();
    }
    versao = data[0].versao;
    if (pendente) { timer = setTimeout(enviar, 0); status('Salvando…'); } else status('Salvo na nuvem ✓', 'ok');
  }

  async function recarregar(aviso) {
    const { data, error } = await sb.from(TABELA).select('dados, versao').maybeSingle();
    if (error || !data) return;
    aplicar(data);
    if (aviso) toast(aviso);
  }

  // ao voltar para a janela, busca o que foi lançado em outro computador
  async function verificar() {
    if (!usuario) return;
    if (pendente && !salvando) return enviar();
    if (salvando) return;
    const { data } = await sb.from(TABELA).select('versao').maybeSingle();
    if (data && data.versao > versao) recarregar('Dados atualizados com o que foi lançado em outro computador.');
  }

  async function iniciar() {
    window.addEventListener('focus', verificar);
    window.addEventListener('online', verificar);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) verificar(); });
    window.addEventListener('beforeunload', (e) => { if (pendente || salvando) { e.preventDefault(); e.returnValue = ''; } });

    const form = el('#form-login');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      msgLogin('Entrando…');
      const { data, error } = await sb.auth.signInWithPassword({ email: form.email.value.trim(), password: form.senha.value });
      if (error) return msgLogin(traduzir(error));
      msgLogin(''); form.senha.value = '';
      entrou(data.user);
    });
    el('#criar-conta').addEventListener('click', async () => {
      if (!form.reportValidity()) return;
      msgLogin('Criando conta…');
      const { data, error } = await sb.auth.signUp({ email: form.email.value.trim(), password: form.senha.value });
      if (error) return msgLogin(traduzir(error));
      if (data.session) { msgLogin(''); form.senha.value = ''; return entrou(data.user); }
      msgLogin('Conta criada! Abra o e-mail de confirmação que o Supabase enviou e depois clique em Entrar.');
    });
    el('#sair').addEventListener('click', async () => {
      if ((pendente || salvando) && !confirm('Ainda há alterações sendo salvas. Sair mesmo assim?')) return;
      await sb.auth.signOut();
      usuario = null;
      el('#nuvem').hidden = true;
      mostrarLogin(true);
    });

    const { data: { session } } = await sb.auth.getSession();
    if (session) entrou(session.user); else mostrarLogin(true);
  }

  return { iniciar, agendar };
})();
