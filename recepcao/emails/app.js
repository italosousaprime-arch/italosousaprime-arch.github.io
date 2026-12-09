// Central de E-mails — Prime Recepção. Sem dependências: fala com o Supabase (sessão do app) e com a função "gmail".
(() => {
  "use strict";
  const CFG = window.PRIME_EMAILS;
  const REF = new URL(CFG.supabaseUrl).hostname.split(".")[0];
  const CHAVE_SESSAO = `sb-${REF}-auth-token`;
  const FN = `${CFG.funcoesUrl || CFG.supabaseUrl}/functions/v1/gmail`;
  const $ = (s, r = document) => r.querySelector(s);
  const app = $("#app");

  const est = {
    pasta: "PRIM", busca: "", filtro: "todas", itens: [], proxima: null, historyId: null,
    sel: null, conversa: null, conta: null, empresas: [], vinculos: [], envios: [], carregando: false,
    anexos: [], compor: null,
  };

  // Pastas: as quatro primeiras são as abas da Caixa de entrada do próprio Gmail (categorias).
  const PASTAS = {
    PRIM: { api: "INBOX", q: "category:primary", nome: "Principal", ic: "📥", dica: "Pessoas e clientes, sem propaganda" },
    UPD: { api: "INBOX", q: "category:updates", nome: "Atualizações", ic: "🔔", dica: "Avisos, confirmações, contas e boletos" },
    PROMO: { api: "INBOX", q: "category:promotions", nome: "Promoções", ic: "🏷️", dica: "Ofertas e marketing" },
    SOCIAL: { api: "INBOX", q: "category:social", nome: "Social", ic: "👥", dica: "Redes sociais" },
    SENT: { api: "SENT", q: "", nome: "Enviados", ic: "📤", dica: "Tudo o que saiu desta conta (Central, Gmail e Outlook)" },
    ALL: { api: "ALL", q: "", nome: "Todas as mensagens", ic: "🗂️", dica: "Tudo, inclusive arquivadas" },
    HIST: { nome: "Histórico da Central", ic: "🧾", dica: "Envios feitos por esta Central, com status" },
  };
  const CATEGORIAS = { CATEGORY_PROMOTIONS: ["Promoção", "promo"], CATEGORY_SOCIAL: ["Social", "social"], CATEGORY_UPDATES: ["Atualização", "upd"], CATEGORY_FORUMS: ["Fórum", "upd"] };
  const CORES = ["#c99a2e", "#4f7cac", "#5b8c5a", "#a05c7b", "#7a6cc4", "#c0673f", "#3d8f8f", "#8a7a5c"];
  const iniciais = (n) => (String(n).replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("") || "?").toUpperCase();
  const cor = (t) => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return CORES[h % CORES.length]; };

  // ---------- util ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const emailDe = (s) => (/<([^>]+)>/.exec(s ?? "")?.[1] ?? String(s ?? "")).trim().toLowerCase();
  const nomeDe = (s) => { const m = /^\s*"?([^"<]*?)"?\s*<[^>]+>/.exec(s ?? ""); return (m?.[1] || emailDe(s)).trim(); };
  const enderecos = (s) => String(s ?? "").split(/[,;]/).map(emailDe).filter((e) => e.includes("@"));
  const quando = (ms) => {
    const d = new Date(ms), hoje = new Date();
    return d.toDateString() === hoje.toDateString()
      ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: d.getFullYear() === hoje.getFullYear() ? undefined : "2-digit" });
  };
  // O Gmail manda o trecho (snippet) já com entidades HTML (&#39; &quot;...): decodifica antes de escapar de novo.
  const _dec = document.createElement("textarea");
  const desent = (t) => { _dec.innerHTML = String(t ?? ""); return _dec.value; };
  const dataHora = (ms) => new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const tamanho = (b) => b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
  let toastT;
  function toast(msg, erro = false) {
    const t = $("#toast"); t.textContent = msg; t.className = `toast vis${erro ? " erro" : ""}`;
    clearTimeout(toastT); toastT = setTimeout(() => (t.className = "toast"), erro ? 7000 : 3500);
  }

  // ---------- sessão do Supabase (a mesma do app) ----------
  function sessao() { try { return JSON.parse(localStorage.getItem(CHAVE_SESSAO) || "null"); } catch { return null; } }
  let renovando = null;
  async function token() {
    let s = sessao();
    if (!s?.access_token) return null;
    if ((s.expires_at ?? 0) * 1000 - Date.now() > 60_000) return s.access_token;
    renovando ||= (async () => {
      const r = await fetch(`${CFG.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST", headers: { apikey: CFG.chave, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: s.refresh_token }),
      });
      if (!r.ok) return null;
      const n = await r.json();
      localStorage.setItem(CHAVE_SESSAO, JSON.stringify(n));
      return n;
    })().finally(() => setTimeout(() => (renovando = null), 0));
    s = await renovando;
    return s?.access_token ?? null;
  }
  async function rest(caminho, init = {}) {
    const t = await token();
    const r = await fetch(`${CFG.supabaseUrl}/rest/v1/${caminho}`, {
      ...init, headers: { apikey: CFG.chave, Authorization: `Bearer ${t}`, "Content-Type": "application/json", ...(init.headers || {}) },
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || r.statusText);
    return r.status === 204 ? null : r.json().catch(() => null);
  }
  async function api(acao, dados = {}) {
    const t = await token();
    if (!t) throw Object.assign(new Error("Sessão expirada. Entre no sistema novamente."), { codigo: "sessao" });
    let r;
    try {
      r = await fetch(FN, { method: "POST", headers: { apikey: CFG.funcoesChave || CFG.chave, Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: JSON.stringify({ acao, ...dados }) });
    } catch { throw Object.assign(new Error("Sem conexão com o servidor da Central de E-mails."), { codigo: "rede" }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.erro || `Falha (${r.status})`), { codigo: j.codigo || (r.status === 404 ? "sem_funcao" : "erro") });
    return j;
  }

  // ---------- clientes (empresas já cadastradas) ----------
  async function carregarClientes() {
    try {
      const linhas = await rest("registros?select=id,colecao,dados&colecao=in.(empresas,emails_clientes)");
      est.empresas = linhas.filter((l) => l.colecao === "empresas").map((l) => l.dados);
      est.vinculos = linhas.filter((l) => l.colecao === "emails_clientes").map((l) => ({ ...l.dados, _id: l.id }));
    } catch (e) { console.warn("clientes:", e); }
  }
  const empresaPorEmail = (email) => {
    const v = est.vinculos.find((v) => v.email === email);
    return v ? { vinculo: v, empresa: est.empresas.find((e) => e.id === v.empresaId) } : null;
  };
  function sugestoes() {
    $("#sugestoes").innerHTML = est.vinculos.map((v) => {
      const e = est.empresas.find((x) => x.id === v.empresaId);
      return `<option value="${esc(v.email)}">${esc(e?.nome ?? "")}</option>`;
    }).join("");
  }

  // ---------- telas de estado ----------
  function cartao(html) { app.className = "corpo"; app.innerHTML = `<div class="painel historico" style="grid-column:1/-1"><div class="cartao">${html}</div></div>`; }
  function telaSemLogin() {
    cartao(`<h2>Entre no sistema primeiro</h2><p>A Central de E-mails usa o mesmo login da Prime Recepção.</p><a class="botao primario" href="../">Ir para o login</a>`);
  }
  function telaErro(e) {
    if (e.codigo === "sessao") return telaSemLogin();
    if (e.codigo === "permissao") return cartao(`<h2>Acesso restrito</h2><p>${esc(e.message)}</p><a class="botao secundario" href="../">Voltar ao sistema</a>`);
    if (e.codigo === "sem_funcao") return cartao(`<h2>Servidor da Central ainda não instalado</h2><p>A função <code>gmail</code> não foi encontrada no Supabase. Veja o passo a passo em <code>central-emails/LEIA-ME.md</code>.</p>`);
    cartao(`<h2>Não foi possível abrir a Central</h2><p>${esc(e.message)}</p><button class="botao secundario" onclick="location.reload()">Tentar de novo</button>`);
  }
  function telaConectar(st) {
    if (!st.configurado) {
      return cartao(`<h2>Falta cadastrar as credenciais do Google</h2>
        <p>O servidor da Central está instalado, mas ainda não recebeu o <b>Client ID</b> e o <b>Client Secret</b> do Google Cloud.</p>
        <p class="nota">Endereço de retorno a cadastrar no Google: <code>${esc(FN)}/callback</code></p>`);
    }
    cartao(`<h2>Conectar a conta Gmail</h2>
      <p>A Central usa a API oficial do Gmail. Você entra pela tela do próprio Google; nenhuma senha passa pelo sistema.</p>
      <ul><li>Os e-mails enviados aqui aparecem em <b>Enviados</b> do Gmail e no Outlook.</li>
      <li>Permissão pedida: ler, organizar e enviar e-mails (gmail.modify).</li></ul>
      <button class="botao primario" id="btn-conectar">Conectar com o Google</button>`);
    $("#btn-conectar").onclick = async (ev) => {
      ev.target.disabled = true;
      try { location.href = (await api("conectar")).url; } catch (e) { ev.target.disabled = false; toast(e.message, true); }
    };
  }

  // ---------- layout principal ----------
  function montarLayout() {
    app.className = "corpo";
    app.innerHTML = `
      <aside class="painel lateral">
        <h1>Gmail</h1>
        <button class="botao primario largo" id="btn-nova">✉️ Nova mensagem</button>
        <div class="grupo">Caixa de entrada</div>
        ${["PRIM", "UPD", "PROMO", "SOCIAL"].map(botaoPasta).join("")}
        <div class="grupo">Saída</div>
        ${botaoPasta("SENT")}${botaoPasta("HIST")}
        <div class="grupo">Arquivo</div>
        ${botaoPasta("ALL")}
      </aside>
      <section class="painel lista-p">
        <div class="lista-cab"><div><b id="titulo-pasta"></b><div class="nota" id="dica-pasta"></div></div><span class="nota" id="total-pasta"></span></div>
        <div class="barra">
          <input class="entrada" id="busca" type="search" placeholder="Buscar por nome, e-mail ou assunto">
          <select class="entrada" id="filtro" aria-label="Filtro"><option value="todas">Todas</option><option value="nao_lidas">Não lidas</option><option value="lidas">Lidas</option></select>
          <button class="icone" id="btn-atualizar" title="Atualizar" aria-label="Atualizar">⟳</button>
        </div>
        <div class="lista" id="lista"></div>
      </section>
      <section class="painel leitura" id="leitura"><div class="vazio">Selecione uma mensagem para ler.</div></section>`;
    $("#btn-nova").onclick = () => abrirCompor({ modo: "novo" });
    app.querySelectorAll(".pasta").forEach((b) => (b.onclick = () => trocarPasta(b.dataset.pasta)));
    let t;
    $("#busca").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { est.busca = e.target.value; recarregar(); }, 450); };
    $("#filtro").onchange = (e) => { est.filtro = e.target.value; recarregar(); };
    $("#btn-atualizar").onclick = () => recarregar();
    marcarPasta();
  }
  function botaoPasta(k) {
    const P = PASTAS[k];
    return `<button class="pasta" data-pasta="${k}" title="${esc(P.dica)}"><span><span class="ic">${P.ic}</span>${esc(P.nome)}</span><span class="contador" data-cont="${k}" hidden></span></button>`;
  }
  function marcarPasta() {
    app.querySelectorAll(".pasta").forEach((b) => b.classList.toggle("ativa", b.dataset.pasta === est.pasta));
    const P = PASTAS[est.pasta]; if (!P || !$("#titulo-pasta")) return;
    $("#titulo-pasta").textContent = `${P.ic} ${P.nome}`; $("#dica-pasta").textContent = P.dica;
  }
  function trocarPasta(p) {
    if (est.pasta === "HIST" || p === "HIST") { est.pasta = p; montarLayout(); }
    est.pasta = p; marcarPasta(); est.sel = null;
    if (p === "HIST") return mostrarHistorico();
    $("#leitura").innerHTML = `<div class="vazio">Selecione uma mensagem para ler.</div>`;
    recarregar();
  }

  async function recarregar(mais = false) {
    if (est.pasta === "HIST") return mostrarHistorico();
    if (est.carregando) return;
    est.carregando = true;
    const lista = $("#lista");
    if (!mais) lista.innerHTML = `<div class="aviso-centro">Carregando…</div>`;
    try {
      const P = PASTAS[est.pasta] || PASTAS.PRIM;
      // Com busca digitada, procura em toda a pasta (sem limitar à categoria).
      const busca = [est.busca.trim() ? "" : P.q, est.busca].filter(Boolean).join(" ");
      const r = await api("listar", { pasta: P.api, busca, filtro: est.filtro, pagina: mais ? est.proxima : null });
      est.itens = mais ? [...est.itens, ...r.itens] : r.itens;
      est.proxima = r.proxima;
      if (r.historyId) est.historyId = r.historyId;
      desenharLista();
      if (!mais) { $("#total-pasta").textContent = r.total ? `${r.total > 200 ? "200+" : r.total} mensage${r.total > 1 ? "ns" : "m"}` : ""; contarNaoLidas(); }
    } catch (e) {
      if (e.codigo === "desconectado") return iniciar();
      lista.innerHTML = `<div class="aviso-centro">${esc(e.message)}</div>`;
    } finally { est.carregando = false; }
  }
  let contando = false;
  async function contarNaoLidas() {
    if (contando) return; contando = true;
    try {
      await Promise.all(["PRIM", "UPD", "PROMO", "SOCIAL"].map(async (k) => {
        const r = await api("listar", { pasta: "INBOX", busca: PASTAS[k].q, filtro: "nao_lidas", limite: 1 }).catch(() => null);
        const c = app.querySelector(`[data-cont="${k}"]`); if (!c || !r) return;
        const n = r.itens.length ? Math.max(r.total, 1) : 0;
        c.hidden = !n; c.textContent = n > 99 ? "99+" : n;
      }));
    } finally { contando = false; }
  }
  function desenharLista() {
    const lista = $("#lista");
    if (!est.itens.length) {
      lista.innerHTML = `<div class="aviso-centro">${est.pasta === "SENT" && !est.busca
        ? `Esta conta ainda não enviou nenhum e-mail.<br>O que você mandar por <b>Nova mensagem</b>, responder ou encaminhar aparece aqui (e no Enviados do Gmail).`
        : "Nenhuma mensagem encontrada."}</div>`;
      return;
    }
    const enviados = est.pasta === "SENT";
    lista.innerHTML = est.itens.map((m) => {
      const outro = enviados ? m.para : m.de;
      const cli = enderecos(enviados ? `${m.para},${m.cc}` : m.de).map(empresaPorEmail).find(Boolean);
      const nome = nomeDe(String(outro || "").split(",")[0]) || "(sem destinatário)";
      const mais = enviados ? enderecos(`${m.para},${m.cc}`).length - 1 : 0;
      const cat = (m.rotulos || []).map((r) => CATEGORIAS[r]).find(Boolean);
      const meu = !enviados && (m.rotulos || []).includes("SENT");
      const tags = [
        cli?.empresa ? `<span class="tag cliente">🏢 ${esc(cli.empresa.nome)}</span>` : "",
        enviados ? `<span class="tag ok">enviado</span>` : meu ? `<span class="tag ok">você enviou</span>` : "",
        cat && est.pasta !== "PROMO" && est.pasta !== "SOCIAL" && est.pasta !== "UPD" ? `<span class="tag ${cat[1]}">${cat[0]}</span>` : "",
        !enviados && !cat && (m.rotulos || []).includes("INBOX") && est.pasta !== "PRIM" ? `<span class="tag pessoal">Principal</span>` : "",
      ].join("");
      return `<button class="item${m.lida ? "" : " nao-lida"}${est.sel === m.threadId ? " sel" : ""}" data-t="${esc(m.threadId)}" data-id="${esc(m.id)}">
        <span class="avatar" style="background:${cor(emailDe(String(outro || "").split(",")[0]))}">${esc(iniciais(nome))}</span>
        <span class="item-txt">
        <span class="l1"><span class="quem">${enviados ? `<span class="nota">Para</span> ` : ""}${esc(nome)}${mais > 0 ? ` <span class="nota">+${mais}</span>` : ""}</span><span class="quando">${m.temAnexo ? "📎 " : ""}${quando(m.data)}</span></span>
        <span class="ass">${esc(m.assunto || "(sem assunto)")}</span>
        <span class="tre">${esc(desent(m.trecho))}</span>
        ${tags ? `<span class="tags">${tags}</span>` : ""}</span></button>`;
    }).join("") + (est.proxima ? `<button class="botao secundario mais" id="btn-mais">Carregar mais</button>` : "");
    lista.querySelectorAll(".item").forEach((b) => (b.onclick = () => abrirConversa(b.dataset.t, b.dataset.id)));
    $("#btn-mais")?.addEventListener("click", () => recarregar(true));
  }

  // ---------- leitura ----------
  async function abrirConversa(threadId, msgId) {
    est.sel = threadId;
    app.classList.add("lendo");
    app.querySelectorAll(".item").forEach((b) => b.classList.toggle("sel", b.dataset.t === threadId));
    const L = $("#leitura");
    L.innerHTML = `<div class="vazio">Abrindo…</div>`;
    try {
      const c = await api("conversa", { threadId });
      est.conversa = c;
      desenharConversa(c);
      const naoLidas = c.mensagens.filter((m) => !m.lida).map((m) => m.id);
      if (naoLidas.length) {
        await api("marcar", { ids: naoLidas, lida: true }).catch(() => {});
        est.itens.forEach((m) => { if (m.threadId === threadId) m.lida = true; });
        desenharLista(); contarNaoLidas();
      }
    } catch (e) { L.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; }
  }
  function blocoCliente(m) {
    const minha = (est.conta?.email || "").toLowerCase();
    const envolvidos = [...new Set(enderecos(`${m.de},${m.para},${m.cc}`))].filter((e) => e !== minha);
    return envolvidos.map((email) => {
      const c = empresaPorEmail(email);
      return c?.empresa
        ? `<div class="cliente">🏢 <b>${esc(c.empresa.nome)}</b> · ${esc(email)} · <button class="link" data-hist="${esc(email)}">ver histórico</button> · <button class="link" data-desv="${esc(c.vinculo._id)}">desvincular</button></div>`
        : `<div class="cliente">${esc(email)} · <button class="link" data-vinc="${esc(email)}">vincular a uma empresa</button> · <button class="link" data-hist="${esc(email)}">ver histórico</button></div>`;
    }).join("");
  }
  function desenharConversa(c) {
    const L = $("#leitura");
    const ult = c.mensagens[c.mensagens.length - 1];
    L.innerHTML = `
      <div class="conv-topo"><div><button class="botao secundario voltar-lista" id="btn-voltar">← Voltar</button><h2>${esc(ult?.assunto || "(sem assunto)")}</h2><div class="nota">${c.mensagens.length} mensage${c.mensagens.length > 1 ? "ns" : "m"} na conversa</div></div>
      <div class="acoes-topo"><button class="botao ia" id="btn-resumir">✨ Resumir com IA</button><button class="botao secundario" id="btn-nao-lida">Marcar como não lida</button></div></div>
      <div id="resumo-ia"></div>
      ${c.mensagens.map((m, i) => `
        <article class="msg${i < c.mensagens.length - 1 ? " recolhida" : ""}" data-id="${esc(m.id)}">
          <div class="msg-cab"><div><div class="de">${esc(nomeDe(m.de))} <span class="meta">&lt;${esc(emailDe(m.de))}&gt;</span></div>
            <div class="meta">Para: ${esc(m.para)}${m.cc ? ` · Cc: ${esc(m.cc)}` : ""}</div></div>
            <div class="meta">${dataHora(m.data)}</div></div>
          <div class="tre">${esc(desent(m.trecho))}</div>
          ${blocoCliente(m)}
          <div class="msg-corpo"><iframe sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin" referrerpolicy="no-referrer" title="Conteúdo da mensagem"></iframe></div>
          ${m.anexos.length ? `<div class="anexos">${m.anexos.map((a) => `<button class="anexo" data-msg="${esc(m.id)}" data-att="${esc(a.attachmentId)}" data-nome="${esc(a.nome)}" data-tipo="${esc(a.tipo)}">📎 ${esc(a.nome)} <span class="nota">${tamanho(a.tamanho)}</span></button>`).join("")}</div>` : ""}
          <div class="acoes">
            <button class="botao ia" data-resp-ia="${esc(m.id)}">✨ Responder com IA</button>
            <button class="botao secundario" data-resp="${esc(m.id)}">↩ Responder</button>
            <button class="botao secundario" data-todos="${esc(m.id)}">↩ Responder a todos</button>
            <button class="botao secundario" data-enc="${esc(m.id)}">↪ Encaminhar</button>
          </div>
        </article>`).join("")}`;
    L.querySelectorAll(".msg").forEach((el, i) => {
      const m = c.mensagens[i];
      el.querySelector(".msg-cab").onclick = () => { el.classList.toggle("recolhida"); ajustar(el.querySelector("iframe")); };
      const f = el.querySelector("iframe");
      const corpo = m.html || `<pre style="white-space:pre-wrap;font-family:inherit">${esc(m.texto)}</pre>`;
      f.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><meta http-equiv="Content-Security-Policy" content="script-src 'none'"><style>body{margin:12px;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;word-wrap:break-word}img{max-width:100%;height:auto}</style></head><body>${corpo}</body></html>`;
      f.onload = () => ajustar(f);
    });
    L.querySelectorAll(".anexo").forEach((b) => (b.onclick = () => abrirAnexo(b)));
    L.querySelectorAll("[data-resp]").forEach((b) => (b.onclick = () => responder(b.dataset.resp, false)));
    L.querySelectorAll("[data-todos]").forEach((b) => (b.onclick = () => responder(b.dataset.todos, true)));
    L.querySelectorAll("[data-enc]").forEach((b) => (b.onclick = () => encaminhar(b.dataset.enc)));
    L.querySelectorAll("[data-vinc]").forEach((b) => (b.onclick = () => abrirVincular(b.dataset.vinc)));
    L.querySelectorAll("[data-desv]").forEach((b) => (b.onclick = () => desvincular(b.dataset.desv)));
    L.querySelectorAll("[data-hist]").forEach((b) => (b.onclick = () => historicoCliente(b.dataset.hist)));
    $("#btn-voltar").onclick = () => app.classList.remove("lendo");
    $("#btn-resumir").onclick = () => resumirIA(c.id);
    L.querySelectorAll("[data-resp-ia]").forEach((b) => (b.onclick = () => responderIA(b)));
    $("#btn-nao-lida").onclick = async () => {
      try {
        await api("marcar", { ids: [ult.id], lida: false });
        est.itens.forEach((m) => { if (m.id === ult.id) m.lida = false; });
        desenharLista(); contarNaoLidas(); toast("Marcada como não lida.");
      } catch (e) { toast(e.message, true); }
    };
  }
  function ajustar(f) { try { f.style.height = Math.min(f.contentDocument.documentElement.scrollHeight + 4, 4000) + "px"; } catch {} }
  async function abrirAnexo(b) {
    const txt = b.innerHTML; b.disabled = true; b.textContent = "Baixando…";
    try {
      const { base64 } = await api("anexo", { messageId: b.dataset.msg, attachmentId: b.dataset.att });
      const bin = atob(base64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: b.dataset.tipo || "application/octet-stream" }));
      const visivel = /^(application\/pdf|image\/|text\/plain)/.test(b.dataset.tipo);
      const a = document.createElement("a");
      a.href = url;
      if (visivel) a.target = "_blank"; else a.download = b.dataset.nome;
      a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { toast(e.message, true); }
    b.disabled = false; b.innerHTML = txt;
  }

  // ---------- assistente de IA (Muse da Meta) ----------
  function iaLigada() {
    if (est.conta?.ia) return true;
    toast("O assistente de IA ainda não foi ligado: falta cadastrar a chave da IA no servidor.", true);
    return false;
  }
  async function resumirIA(threadId) {
    if (!iaLigada()) return;
    const box = $("#resumo-ia"), btn = $("#btn-resumir");
    btn.disabled = true; box.innerHTML = `<div class="caixa-ia">✨ Lendo a conversa…</div>`;
    try {
      const r = await api("ia", { tipo: "resumir", threadId });
      if (est.sel !== threadId) return;
      box.innerHTML = `<div class="caixa-ia"><div class="caixa-ia-cab"><b>✨ Resumo da IA</b><button class="link" id="fechar-resumo">fechar</button></div><div class="caixa-ia-txt">${esc(r.texto).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</div><div class="nota">Gerado por IA (${esc(r.modelo)}). Confira antes de agir.</div></div>`;
      $("#fechar-resumo").onclick = () => (box.innerHTML = "");
    } catch (e) { box.innerHTML = ""; toast(e.message, true); }
    finally { if ($("#btn-resumir")) $("#btn-resumir").disabled = false; }
  }
  async function responderIA(b) {
    if (!iaLigada()) return;
    const txt = b.textContent; b.disabled = true; b.textContent = "✨ Escrevendo…";
    try {
      const r = await api("ia", { tipo: "responder", threadId: est.sel });
      responder(b.dataset.respIa, false);
      $("#form-compor").corpo.value = r.texto.replace(/\*\*(.+?)\*\*/g, "$1");
      $("#compor-nota").textContent = "Texto sugerido pela IA: revise antes de enviar. O histórico da conversa vai citado abaixo.";
    } catch (e) { toast(e.message, true); }
    finally { b.disabled = false; b.textContent = txt; }
  }
  $("#btn-melhorar").onclick = async (ev) => {
    const b = ev.currentTarget, f = $("#form-compor");
    if (!f.corpo.value.trim()) return toast("Escreva o texto primeiro; a IA revisa o que estiver na mensagem.", true);
    if (!iaLigada()) return;
    const txt = b.textContent; b.disabled = true; b.textContent = "✨ Revisando…";
    try {
      const anterior = f.corpo.value;
      const r = await api("ia", { tipo: "melhorar", texto: anterior });
      f.corpo.value = r.texto.replace(/\*\*(.+?)\*\*/g, "$1");
      $("#compor-nota").innerHTML = `Texto revisado pela IA. <button type="button" class="link" id="desfazer-ia">Desfazer</button>`;
      $("#desfazer-ia").onclick = () => { f.corpo.value = anterior; $("#compor-nota").textContent = ""; };
    } catch (e) { toast(e.message, true); }
    finally { b.disabled = false; b.textContent = txt; }
  };

  // ---------- compor / responder / encaminhar ----------
  const msgPorId = (id) => est.conversa?.mensagens.find((m) => m.id === id);
  function responder(id, todos) {
    const m = msgPorId(id); if (!m) return;
    const minha = (est.conta?.email || "").toLowerCase();
    const enviadoPorMim = emailDe(m.de) === minha;
    const para = enviadoPorMim ? m.para : m.de;
    const cc = todos ? [...enderecos(`${enviadoPorMim ? "" : m.para},${m.cc}`)].filter((e) => e !== minha && !enderecos(para).includes(e)).join(", ") : "";
    abrirCompor({ modo: "responder", refId: id, para, cc, assunto: /^(re|res)\s*:/i.test(m.assunto) ? m.assunto : `Re: ${m.assunto}`,
      nota: "O histórico da conversa vai citado abaixo da sua resposta, na mesma conversa do Gmail." });
  }
  function encaminhar(id) {
    const m = msgPorId(id); if (!m) return;
    abrirCompor({ modo: "encaminhar", refId: id, assunto: /^(enc|fwd?)\s*:/i.test(m.assunto) ? m.assunto : `Enc: ${m.assunto}`, originais: m.anexos,
      nota: "A mensagem original vai abaixo do seu texto." });
  }
  function abrirCompor(o) {
    est.compor = o; est.anexos = [];
    const f = $("#form-compor");
    f.reset();
    $("#compor-titulo").textContent = { novo: "Nova mensagem", responder: "Responder", encaminhar: "Encaminhar" }[o.modo];
    f.para.value = o.para || ""; f.cc.value = o.cc || ""; f.cco.value = ""; f.assunto.value = o.assunto || "";
    $("#compor-nota").textContent = o.nota || "";
    $("#anexos-originais").innerHTML = o.originais?.length
      ? `<div class="nota">Anexos da mensagem original:</div><ul class="chips">${o.originais.map((a) => `<li><label><input type="checkbox" checked value="${esc(a.attachmentId)}"> ${esc(a.nome)}</label></li>`).join("")}</ul>` : "";
    desenharAnexos();
    $("#compor").showModal();
    (o.para ? f.corpo : f.para).focus();
  }
  function desenharAnexos() {
    $("#lista-anexos").innerHTML = est.anexos.map((a, i) => `<li>${esc(a.nome)} <span class="nota">${tamanho(a.tamanhoBytes)}</span><button type="button" data-i="${i}" aria-label="Remover">✕</button></li>`).join("");
    $("#lista-anexos").querySelectorAll("button").forEach((b) => (b.onclick = () => { est.anexos.splice(+b.dataset.i, 1); desenharAnexos(); }));
  }
  $("#arquivos").onchange = async (e) => {
    for (const file of e.target.files) {
      const total = est.anexos.reduce((s, a) => s + a.tamanhoBytes, 0) + file.size;
      if (total > 20 * 1024 * 1024) { toast("Os anexos passam de 20 MB. Use um link do Drive para arquivos grandes.", true); break; }
      const base64 = await new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = erro; r.readAsDataURL(file); });
      est.anexos.push({ nome: file.name, tipo: file.type || "application/octet-stream", base64, tamanhoBytes: file.size });
    }
    e.target.value = ""; desenharAnexos();
  };
  document.querySelectorAll("[data-fechar]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  $("#form-compor").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, o = est.compor, btn = $("#btn-enviar");
    if (!f.para.value.trim()) return toast("Informe o destinatário.", true);
    if (!f.assunto.value.trim() && !confirmarSemAssunto()) return;
    btn.disabled = true; btn.textContent = "Enviando…";
    try {
      const corpo = {
        modo: o.modo, refId: o.refId, para: f.para.value, cc: f.cc.value, cco: f.cco.value, assunto: f.assunto.value, corpo: f.corpo.value,
        anexos: est.anexos.map(({ nome, tipo, base64 }) => ({ nome, tipo, base64 })),
      };
      if (o.modo === "encaminhar") corpo.anexosOriginais = [...$("#anexos-originais").querySelectorAll("input:checked")].map((i) => i.value);
      await api("enviar", corpo);
      $("#compor").close();
      toast("Mensagem enviada. Ela já está em Enviados do Gmail.");
      if (o.modo === "responder" && est.sel) abrirConversa(est.sel);
      setTimeout(() => recarregar(), 1500);
    } catch (err) {
      toast(`Não foi enviada: ${err.message}`, true);
    } finally { btn.disabled = false; btn.textContent = "Enviar"; }
  };
  let avisouAssunto = false;
  function confirmarSemAssunto() {
    if (avisouAssunto) { avisouAssunto = false; return true; }
    avisouAssunto = true; toast("A mensagem está sem assunto. Clique em Enviar de novo para mandar assim mesmo.");
    return false;
  }

  // ---------- vínculo com empresas ----------
  let emailVinc = "";
  function abrirVincular(email) {
    emailVinc = email;
    $("#vincular-email").textContent = `E-mail: ${email}. O cadastro da empresa não é alterado nem duplicado; só fica registrado que este e-mail pertence a ela.`;
    $("#vincular-busca").value = ""; filtrarEmpresas("");
    $("#vincular").showModal(); $("#vincular-busca").focus();
  }
  const normal = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  function filtrarEmpresas(q) {
    const n = normal(q), dig = q.replace(/\D/g, "");
    const lista = est.empresas.filter((e) => !q || normal(e.nome).includes(n) || (dig && String(e.cnpj ?? "").includes(dig))).slice(0, 40);
    $("#vincular-lista").innerHTML = lista.map((e) => `<li><button type="button" data-id="${esc(e.id)}">${esc(e.nome)}<small>${esc(e.cnpj ?? "")} · ${esc(e.regime ?? "")}</small></button></li>`).join("") || `<li class="nota">Nenhuma empresa encontrada.</li>`;
    $("#vincular-lista").querySelectorAll("button").forEach((b) => (b.onclick = () => vincular(b.dataset.id)));
  }
  $("#vincular-busca").oninput = (e) => filtrarEmpresas(e.target.value);
  async function vincular(empresaId) {
    const id = `email_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const dados = { id, email: emailVinc, empresaId, criadoEm: new Date().toISOString() };
    try {
      await rest("registros", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ id, colecao: "emails_clientes", dados }) });
      est.vinculos.push({ ...dados, _id: id }); sugestoes();
      $("#vincular").close(); toast("E-mail vinculado à empresa.");
      if (est.conversa) desenharConversa(est.conversa);
      desenharLista();
    } catch (e) { toast(`Não foi possível vincular: ${e.message}`, true); }
  }
  async function desvincular(id) {
    try {
      await rest(`registros?id=eq.${encodeURIComponent(id)}&colecao=eq.emails_clientes`, { method: "DELETE" });
      est.vinculos = est.vinculos.filter((v) => v._id !== id); sugestoes();
      if (est.conversa) desenharConversa(est.conversa);
      desenharLista(); toast("Vínculo removido.");
    } catch (e) { toast(e.message, true); }
  }
  function historicoCliente(email) {
    const c = empresaPorEmail(email);
    const emails = c ? est.vinculos.filter((v) => v.empresaId === c.vinculo.empresaId).map((v) => v.email) : [email];
    est.pasta = "ALL"; est.filtro = "todas";
    est.busca = emails.map((e) => `from:${e} OR to:${e} OR cc:${e}`).join(" OR ");
    if (!$("#busca")) montarLayout();
    $("#busca").value = est.busca; $("#filtro").value = "todas"; marcarPasta();
    app.classList.remove("lendo");
    recarregar();
    toast(c?.empresa ? `Histórico de comunicação: ${c.empresa.nome}` : `Histórico de comunicação com ${email}`);
  }

  // ---------- histórico da Central ----------
  async function mostrarHistorico() {
    app.querySelector(".lista-p")?.remove();
    const L = $("#leitura"); L.classList.add("historico");
    L.innerHTML = `<div class="barra"><input class="entrada" id="busca-hist" type="search" placeholder="Buscar por destinatário ou assunto"></div><div class="lista" id="hist"><div class="aviso-centro">Carregando…</div></div>`;
    try {
      est.envios = (await api("envios")).envios;
    } catch (e) { $("#hist").innerHTML = `<div class="aviso-centro">${esc(e.message)}</div>`; return; }
    const desenhar = (q) => {
      const n = normal(q);
      const linhas = est.envios.filter((v) => !q || normal(`${v.para} ${v.cc ?? ""} ${v.assunto}`).includes(n));
      $("#hist").innerHTML = linhas.length ? `<table class="tabela"><thead><tr><th>Data e hora</th><th>Destinatário</th><th>Assunto</th><th>Tipo</th><th>Status</th><th>Por</th></tr></thead><tbody>${linhas.map((v) => `
        <tr class="${v.thread_id ? "clicavel" : ""}" data-t="${esc(v.thread_id ?? "")}"><td>${dataHora(v.criado_em)}</td><td>${esc(v.para)}${v.cc ? `<div class="nota">Cc: ${esc(v.cc)}</div>` : ""}</td>
        <td>${esc(v.assunto || "(sem assunto)")}${v.qtd_anexos ? ` <span class="nota">📎${v.qtd_anexos}</span>` : ""}</td><td>${esc(v.modo)}</td>
        <td><span class="tag ${v.status === "enviado" ? "ok" : v.status === "erro" ? "erro" : ""}">${esc(v.status)}</span>${v.erro ? `<div class="nota">${esc(v.erro)}</div>` : ""}</td><td class="nota">${esc(v.enviado_por_email ?? "")}</td></tr>`).join("")}</tbody></table>`
        : `<div class="aviso-centro">Nenhum envio registrado ainda.</div>`;
      $("#hist").querySelectorAll("tr.clicavel").forEach((tr) => (tr.onclick = () => { est.pasta = "SENT"; montarLayout(); abrirConversa(tr.dataset.t); recarregar(); }));
    };
    desenhar("");
    $("#busca-hist").oninput = (e) => desenhar(e.target.value);
  }

  // ---------- conta / sincronização ----------
  function ajustarMenu() { const m = $(".menu"); if (m) m.scrollLeft = m.scrollWidth; }
  function desenharConta() {
    const c = $("#conta");
    setTimeout(ajustarMenu, 0);
    if (!est.conta?.conectado) { c.innerHTML = ""; return; }
    c.innerHTML = `<span title="Conectada desde ${esc(dataHora(est.conta.desde))}">● ${esc(est.conta.email)}</span><button class="botao perigo" id="btn-desc">Desconectar</button>`;
    ajustarMenu();
    $("#btn-desc").onclick = async () => {
      if (!$("#btn-desc").dataset.conf) { $("#btn-desc").dataset.conf = 1; $("#btn-desc").textContent = "Confirmar desconexão"; return; }
      try { await api("desconectar"); toast("Conta desconectada."); iniciar(); } catch (e) { toast(e.message, true); }
    };
  }
  let timer;
  function sincronizar() {
    clearInterval(timer);
    timer = setInterval(async () => {
      if (document.hidden || est.pasta === "HIST" || est.carregando || !est.historyId) return;
      try {
        const r = await api("novidades", { historyId: est.historyId });
        if (r.historyId) est.historyId = r.historyId;
        if (r.mudou) { const sel = est.sel; await recarregar(); est.sel = sel; desenharLista(); }
      } catch (e) { if (e.codigo === "desconectado") iniciar(); }
    }, (CFG.atualizarSeg || 60) * 1000);
  }

  async function iniciar() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get("conectado")) toast(`Conta ${h.get("conectado")} conectada.`);
    if (h.get("erro")) toast(h.get("erro"), true);
    if (location.hash) history.replaceState(null, "", location.pathname);
    if (!(await token())) return telaSemLogin();
    try {
      est.conta = await api("status");
    } catch (e) { return telaErro(e); }
    desenharConta();
    if (!est.conta.conectado) return telaConectar(est.conta);
    await carregarClientes(); sugestoes();
    montarLayout();
    await recarregar();
    sincronizar();
  }
  iniciar();
})();
