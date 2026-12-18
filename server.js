// Site do Brasilcraft — divulgação + recarga Pix + venda de addons.
// Sem dependências: só Node puro, leve pro Render grátis e pro Moto G9.
//
// Segurança (mesma linha do site do Universo Chat):
// - Só index.html, style.css e app.js são públicos (imagens embutidas neles). Todo o resto
//   (server.js, dados, .env, configs) responde 404.
// - CSP fechada e cabeçalhos de segurança; site não embute em página alheia.
// - Login do dono trava após 8 senhas erradas (10 min), sessão HttpOnly
//   de 8h e sair invalida a sessão de verdade.
// - Preço de recarga/addon vem SEMPRE do servidor, nunca do navegador.
// - Pedido público só se consulta com o código exato e só mostra o status.
//
// Atenção: no Render grátis o disco é temporário. Pedidos, addons, chave
// Pix e links salvos pelo painel podem sumir num deploy novo/reinício.
// O código do pedido guardado pelo jogador é a prova dele.
//
// Baixar sem link (marca brasilcraft-site-exe-envio · 18/12): o dono envia
// direto no painel o APK do celular e o .EXE do PC (APK pra PC saiu, a
// pedido dele) e o site serve o download. O envio vai em pedaços de 4 MB
// com retomada (o .exe de 73 MB de uma vez só derrubava o servidor ao
// guardar no repositório). Com GITHUB_TOKEN no Render, o arquivo enviado é
// guardado no repositório em segundo plano, em fluxo, e sobrevive a
// reinício/deploy; sem token, fica só no disco temporário e o painel avisa
// que precisa enviar de novo. Guardar nunca derruba o envio nem o servidor.
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');

const PORT = process.env.PORT || 3000;
const PRODUCAO = process.env.NODE_ENV === 'production';
const OWNER_USERNAME = process.env.OWNER_USERNAME;
const OWNER_PASSWORD = process.env.OWNER_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!OWNER_USERNAME || !OWNER_PASSWORD || !SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error('Configure OWNER_USERNAME, OWNER_PASSWORD e SESSION_SECRET no Render.');
  process.exit(1);
}
if (OWNER_PASSWORD.length < 10) {
  console.warn('Aviso: OWNER_PASSWORD curta. Use uma senha longa e exclusiva do painel.');
}

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DADOS_FILE = path.join(DATA_DIR, 'dados.json');
const PADRAO_FILE = path.join(__dirname, 'dados-padrao.json');
const LINK_KEYS = ['apk', 'instagram', 'discord'];

// Pacotes de recarga fixos do Gilberto. Preço em centavos, moeda de ouro.
const PACOTES = [
  { id: 'ouro-50', moedas: 50, centavos: 200 },
  { id: 'ouro-110', moedas: 110, centavos: 400 },
  { id: 'ouro-190', moedas: 190, centavos: 500 },
  { id: 'ouro-300', moedas: 300, centavos: 600 }
];

function lerJson(arquivo) {
  try { return JSON.parse(fs.readFileSync(arquivo, 'utf8')); }
  catch (e) {
    if (e.code !== 'ENOENT') console.error(path.basename(arquivo) + ' inválido:', e.message);
    return null;
  }
}
function texto(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
function limpaUrl(v) {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  if (!t) return '';
  if (t.length > 300) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.href;
  } catch { return null; }
}
function addonPadrao(i) {
  return { nome: '', descricao: '', centavos: 0, ativo: false, rotulo: 'Addon ' + (i + 1) };
}
function limparAddon(a, i) {
  const base = addonPadrao(i);
  if (!a || typeof a !== 'object') return base;
  const centavos = Number.isInteger(a.centavos) && a.centavos >= 0 && a.centavos <= 100000
    ? a.centavos : 0;
  return {
    nome: texto(a.nome, 80).trim(),
    descricao: texto(a.descricao, 300).trim(),
    centavos,
    ativo: a.ativo === true && !!texto(a.nome, 80).trim() && centavos > 0,
    rotulo: base.rotulo
  };
}
function limparNovidade(n) {
  if (!n || typeof n !== 'object') return null;
  const titulo = texto(n.titulo, 200).trim();
  if (!titulo) return null;
  return {
    data: texto(n.data, 20).trim(),
    titulo,
    texto: texto(n.texto, 2000).trim()
  };
}
function limparPedido(p) {
  if (!p || typeof p !== 'object' || typeof p.codigo !== 'string') return null;
  return {
    codigo: p.codigo.slice(0, 30),
    tipo: p.tipo === 'addon' ? 'addon' : 'recarga',
    nick: texto(p.nick, 20),
    item: texto(p.item, 100),
    moedas: Number.isInteger(p.moedas) ? p.moedas : 0,
    centavos: Number.isInteger(p.centavos) ? p.centavos : 0,
    status: ['pendente', 'confirmado', 'recusado'].includes(p.status) ? p.status : 'pendente',
    criadoEm: texto(p.criadoEm, 40)
  };
}
function normalizar(d) {
  const links = {};
  for (const k of LINK_KEYS) links[k] = limpaUrl(d && d.links && d.links[k]) || '';
  const addons = [0, 1, 2].map(i => limparAddon(d && Array.isArray(d.addons) ? d.addons[i] : null, i));
  return {
    links,
    pixKey: texto(d && d.pixKey, 140).trim(),
    addons,
    novidades: (Array.isArray(d && d.novidades) ? d.novidades : [])
      .map(limparNovidade).filter(Boolean).slice(0, 50),
    pedidos: (Array.isArray(d && d.pedidos) ? d.pedidos : [])
      .map(limparPedido).filter(Boolean).slice(0, 1000)
  };
}
// Sem dados do painel (deploy novo no Render grátis) valem os padrões do
// dados-padrao.json. Com dados salvos, o painel manda em tudo.
function lerDados() {
  const salvos = lerJson(DADOS_FILE);
  if (salvos) return normalizar(salvos);
  return normalizar(lerJson(PADRAO_FILE) || {});
}
function salvarDados(dados) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DADOS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(dados, null, 2));
  fs.renameSync(tmp, DADOS_FILE);
}

// ---- Jogo enviado pelo dono (sem link externo) ----
// Dois arquivos fixos: APK do celular e EXE do PC. Nome de armazenamento é
// sempre nosso (nada do nome que veio do navegador vira caminho no disco).
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GITHUB_REPO = process.env.GITHUB_REPO || 'ilhazerobattle-cmd/BRASILCRAFT--SITE';
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || 'main';
const APK_VARIANTES = {
  mobile: { arquivo: 'BrasilCraft-Mobile.apk', rotulo: 'Celular (Mobile)',
    curto: 'APK', extensao: '.apk', pastaRepo: 'apk',
    tipoDownload: 'application/vnd.android.package-archive' },
  exe: { arquivo: 'BrasilCraft-PC.exe', rotulo: 'PC (Windows .exe)',
    curto: 'EXE', extensao: '.exe', pastaRepo: 'downloads',
    tipoDownload: 'application/octet-stream' }
};
const APK_DIR = path.join(DATA_DIR, 'apk');            // enviado pelo painel (disco temporário)
const APK_REPO_DIR = __dirname;                        // pastaRepo de cada variante (sobrevive)
const APK_META_FILE = path.join(APK_DIR, 'meta.json');
const APK_MAX_BYTES = 150 * 1024 * 1024;              // teto do envio
const APK_GITHUB_MAX_BYTES = 90 * 1024 * 1024;        // teto prático da API do GitHub

function lerMetaApk() {
  const meta = lerJson(APK_META_FILE);
  return meta && typeof meta === 'object' ? meta : {};
}
function salvarMetaApk(meta) {
  fs.mkdirSync(APK_DIR, { recursive: true });
  const tmp = APK_META_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2));
  fs.renameSync(tmp, APK_META_FILE);
}
function statSeguro(caminho) {
  try {
    const s = fs.statSync(caminho);
    return s.isFile() && s.size > 0 ? s : null;
  } catch { return null; }
}
// Onde o APK de cada variante está agora: primeiro o recém-enviado no
// painel, depois o guardado no repositório. Removido pelo dono não volta.
function apkAtual(variante) {
  const def = APK_VARIANTES[variante];
  const meta = lerMetaApk()[variante] || {};
  if (meta.removido) return { def, meta, caminho: null, stat: null, origem: null };
  const enviado = path.join(APK_DIR, def.arquivo);
  const statEnviado = statSeguro(enviado);
  if (statEnviado) return { def, meta, caminho: enviado, stat: statEnviado, origem: 'painel' };
  const guardado = path.join(APK_REPO_DIR, def.pastaRepo, def.arquivo);
  const statGuardado = statSeguro(guardado);
  if (statGuardado) return { def, meta, caminho: guardado, stat: statGuardado, origem: 'repositorio' };
  return { def, meta, caminho: null, stat: null, origem: null };
}
function infoApk(variante) {
  const atual = apkAtual(variante);
  return {
    disponivel: !!atual.caminho,
    arquivo: atual.def.arquivo,
    rotulo: atual.def.rotulo,
    tamanho: atual.stat ? atual.stat.size : 0,
    enviadoEm: atual.meta.enviadoEm || null,
    nomeOriginal: atual.meta.nomeOriginal || null,
    guardadoNoGithub: !!(atual.meta.guardadoNoGithub || atual.origem === 'repositorio'),
    guardando: !!atual.meta.guardando,
    erroGuardar: atual.meta.erroGuardar || null
  };
}
function estadoApks() {
  return {
    mobile: infoApk('mobile'),
    exe: infoApk('exe'),
    githubConfigurado: !!GITHUB_TOKEN
  };
}

// Guarda/apaga o arquivo do jogo no repositório via API do GitHub. O token
// fica só nas variáveis do Render — nunca no chat, nunca no código.
// TUDO em fluxo: o arquivo NUNCA é carregado inteiro na memória nem vira
// base64/JSON em cópias (era isso que estourava os 512 MB do Render grátis
// e matava o servidor no meio do envio do .exe de 73 MB).
async function githubApi(metodo, caminhoApi, corpo, timeoutMs) {
  const r = await fetch('https://api.github.com' + caminhoApi, {
    method: metodo,
    headers: {
      'Authorization': 'Bearer ' + GITHUB_TOKEN,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'brasilcraft-site',
      ...(corpo ? { 'Content-Type': 'application/json' } : {})
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(timeoutMs || 90000)
  });
  let dados = {};
  try { dados = await r.json(); } catch { /* sem JSON */ }
  return { status: r.status, dados };
}
function erroGithub(r, oQue) {
  const detalhe = r.dados && r.dados.message
    ? ' (' + String(r.dados.message).slice(0, 120) + ')' : '';
  if (r.status === 401 || r.status === 403) {
    return new Error('o GitHub recusou o token (' + r.status + ')' + detalhe +
      ' — confere se o GITHUB_TOKEN no Render é o token novo, só deste ' +
      'repositório e com Contents em Read and write');
  }
  return new Error('GitHub respondeu ' + r.status + ' ' + oQue + detalhe);
}
function caminhoGithubApk(variante) {
  const def = APK_VARIANTES[variante];
  return '/repos/' + GITHUB_REPO + '/contents/' + def.pastaRepo + '/' + def.arquivo;
}
async function shaGithubApk(variante) {
  const r = await githubApi('GET',
    caminhoGithubApk(variante) + '?ref=' + encodeURIComponent(GITHUB_BRANCH));
  if (r.status === 200 && r.dados && r.dados.sha) return r.dados.sha;
  if (r.status === 404) return null;
  throw erroGithub(r, 'ao procurar o arquivo guardado');
}
// Corpo JSON do blob gerado em fluxo: {"content":"<base64 em pedaços>",
// "encoding":"base64"}. O base64 sai de 3 em 3 bytes alinhados, direto do
// disco pra rede, sem nenhuma cópia do arquivo inteiro na memória.
async function* corpoBlobEmFluxo(caminhoLocal) {
  yield '{"content":"';
  let resto = Buffer.alloc(0);
  for await (const parte of fs.createReadStream(caminhoLocal)) {
    const buf = resto.length ? Buffer.concat([resto, parte]) : parte;
    const usar = buf.length - (buf.length % 3);
    if (usar > 0) yield buf.subarray(0, usar).toString('base64');
    resto = buf.subarray(usar);
  }
  if (resto.length) yield resto.toString('base64');
  yield '","encoding":"base64"}';
}
async function enviarBlobGithub(caminhoLocal) {
  const { Readable } = require('stream');
  const r = await fetch('https://api.github.com/repos/' + GITHUB_REPO + '/git/blobs', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + GITHUB_TOKEN,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'brasilcraft-site',
      'Content-Type': 'application/json'
    },
    body: Readable.from(corpoBlobEmFluxo(caminhoLocal)),
    duplex: 'half',
    // Arquivo grande em rede lenta: 10 min pro blob, não 90 s.
    signal: AbortSignal.timeout(10 * 60 * 1000)
  });
  let dados = {};
  try { dados = await r.json(); } catch { /* sem JSON */ }
  return { status: r.status, dados };
}
// Guarda pela Git Data API (blob -> árvore -> commit -> branch), que é o
// caminho que aguenta o .exe grande. Vale pra APK e EXE, um mecanismo só.
async function guardarApkNoGithub(variante, caminhoLocal) {
  const def = APK_VARIANTES[variante];
  const blob = await enviarBlobGithub(caminhoLocal);
  if (blob.status !== 201 || !blob.dados.sha) {
    throw erroGithub(blob, 'ao guardar o arquivo');
  }
  const ref = await githubApi('GET', '/repos/' + GITHUB_REPO + '/git/ref/heads/' +
    encodeURIComponent(GITHUB_BRANCH));
  if (ref.status !== 200 || !ref.dados.object) {
    throw erroGithub(ref, 'ao ler a branch');
  }
  const commitAtual = ref.dados.object.sha;
  const commit = await githubApi('GET',
    '/repos/' + GITHUB_REPO + '/git/commits/' + commitAtual);
  if (commit.status !== 200 || !commit.dados.tree) {
    throw erroGithub(commit, 'ao ler o commit');
  }
  const arvore = await githubApi('POST', '/repos/' + GITHUB_REPO + '/git/trees', {
    base_tree: commit.dados.tree.sha,
    tree: [{ path: def.pastaRepo + '/' + def.arquivo, mode: '100644',
      type: 'blob', sha: blob.dados.sha }]
  });
  if (arvore.status !== 201 || !arvore.dados.sha) {
    throw erroGithub(arvore, 'ao montar a árvore');
  }
  const novoCommit = await githubApi('POST',
    '/repos/' + GITHUB_REPO + '/git/commits', {
      message: def.curto + ' ' + def.arquivo + ' enviado pelo painel do dono',
      tree: arvore.dados.sha,
      parents: [commitAtual]
    });
  if (novoCommit.status !== 201 || !novoCommit.dados.sha) {
    throw erroGithub(novoCommit, 'ao commitar');
  }
  const atualiza = await githubApi('PATCH',
    '/repos/' + GITHUB_REPO + '/git/refs/heads/' + encodeURIComponent(GITHUB_BRANCH),
    { sha: novoCommit.dados.sha });
  if (atualiza.status !== 200) {
    throw erroGithub(atualiza, 'ao atualizar a branch');
  }
}
// Guardar roda DEPOIS do envio, em segundo plano: o arquivo já está
// baixável e nenhuma falha aqui derruba o envio nem o servidor. O painel
// mostra o estado (guardando / guardado / não guardado + motivo).
const guardandoAgora = new Map();
function atualizarMetaSeAtual(variante, envioId, mudancas) {
  const meta = lerMetaApk();
  const atual = meta[variante];
  if (!atual || atual.envioId !== envioId) return false;
  Object.assign(atual, mudancas);
  salvarMetaApk(meta);
  return true;
}
function agendarGuardarNoGithub(variante, envioId) {
  if (!GITHUB_TOKEN || guardandoAgora.has(variante)) return;
  const def = APK_VARIANTES[variante];
  const caminhoLocal = path.join(APK_DIR, def.arquivo);
  const tarefa = (async () => {
    try {
      await guardarApkNoGithub(variante, caminhoLocal);
      const aindaAtual = atualizarMetaSeAtual(variante, envioId,
        { guardadoNoGithub: true, guardando: false, erroGuardar: null });
      console.log(def.curto + ' guardado no repositório.');
      if (!aindaAtual) {
        // Removido/trocado enquanto guardava: não ressuscita o arquivo.
        await apagarApkDoGithub(variante).catch(e =>
          console.error('Erro ao desfazer guarda do ' + def.curto + ':', e.message));
      }
    } catch (e) {
      console.error('Erro ao guardar ' + def.curto + ' no GitHub:', e.message);
      atualizarMetaSeAtual(variante, envioId, {
        guardadoNoGithub: false,
        guardando: false,
        erroGuardar: 'Não consegui guardar no repositório: ' + e.message +
          '. O arquivo já dá pra baixar, mas some se o site reiniciar — ' +
          'confere o token e envia de novo pra tentar guardar.'
      });
    } finally {
      guardandoAgora.delete(variante);
    }
  })();
  guardandoAgora.set(variante, tarefa);
}
// Se o servidor reiniciou com arquivo no disco ainda não guardado (ou
// guardando), tenta guardar de novo sozinho ao subir.
function retomarGuardasPendentes() {
  if (!GITHUB_TOKEN) return;
  for (const variante of Object.keys(APK_VARIANTES)) {
    const atual = apkAtual(variante);
    if (atual.origem !== 'painel' || atual.meta.guardadoNoGithub) continue;
    if (atual.stat.size > APK_GITHUB_MAX_BYTES) continue;
    const envioId = atual.meta.envioId || 'retomado-' + variante;
    atualizarMetaSeAtual(variante, atual.meta.envioId,
      { envioId, guardando: true, erroGuardar: null });
    agendarGuardarNoGithub(variante, envioId);
  }
}
async function apagarApkDoGithub(variante) {
  const sha = await shaGithubApk(variante);
  if (!sha) return; // já não está lá
  const r = await githubApi('DELETE', caminhoGithubApk(variante), {
    message: 'Remove ' + APK_VARIANTES[variante].curto + ' ' + APK_VARIANTES[variante].arquivo + ' pelo painel do dono',
    sha,
    branch: GITHUB_BRANCH
  });
  if (r.status !== 200) throw new Error('GitHub respondeu ' + r.status);
}

// ---- Envio em pedaços (com retomada) ----
// O navegador manda o arquivo em pedaços de 4 MB, um de cada vez, com
// nova tentativa por pedaço. O servidor guarda cada pedaço no disco e só
// junta tudo no final, em fluxo. Se a rede cair no meio, tocar em Enviar
// de novo continua do pedaço que faltou (mesma sessão pelo nome+tamanho).
const PEDACO_BYTES = 4 * 1024 * 1024;
const ENVIOS_DIR = path.join(APK_DIR, '.envios');

function caminhoEnvio(id) {
  if (!/^[a-f0-9]{24}$/.test(String(id || ''))) return null;
  return path.join(ENVIOS_DIR, id);
}
function lerSessaoEnvio(id) {
  const dir = caminhoEnvio(id);
  if (!dir) return null;
  const sessao = lerJson(path.join(dir, 'sessao.json'));
  return sessao && sessao.id === id ? { dir, sessao } : null;
}
function salvarSessaoEnvio(dir, sessao) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, 'sessao.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(sessao));
  fs.renameSync(tmp, path.join(dir, 'sessao.json'));
}
function tamanhoPedaco(sessao, indice) {
  const resto = sessao.tamanho - indice * PEDACO_BYTES;
  return Math.min(PEDACO_BYTES, resto);
}
function pedacosRecebidos(dir, sessao) {
  const recebidos = [];
  for (let i = 0; i < sessao.pedacos; i++) {
    const stat = statSeguro(path.join(dir, 'pedaco-' + i));
    if (stat && stat.size === tamanhoPedaco(sessao, i)) recebidos.push(i);
  }
  return recebidos;
}
function limparEnviosVelhos() {
  let nomes = [];
  try { nomes = fs.readdirSync(ENVIOS_DIR); } catch { return; }
  const limite = Date.now() - 24 * 60 * 60 * 1000;
  for (const nome of nomes) {
    const dir = caminhoEnvio(nome);
    if (!dir) continue;
    const sessao = lerJson(path.join(dir, 'sessao.json'));
    if (!sessao || !sessao.criadoEm || sessao.criadoEm < limite) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}
async function iniciarEnvio(req, res, variante) {
  const def = APK_VARIANTES[variante];
  const corpo = await lerCorpo(req);
  let nomeOriginal = path.basename(texto(corpo.nome, 200)).slice(0, 120);
  const tamanho = corpo.tamanho;
  const modificado = Number.isFinite(corpo.modificado) ? corpo.modificado : 0;
  if (!nomeOriginal.toLowerCase().endsWith(def.extensao)) {
    return json(res, 400, {
      error: 'Escolhe um arquivo ' + def.extensao + ' de verdade (' + def.arquivo + ').'
    });
  }
  if (!Number.isInteger(tamanho) || tamanho <= 0) {
    return json(res, 400, { error: 'Não consegui ler o tamanho do arquivo. Escolhe de novo.' });
  }
  if (tamanho > APK_MAX_BYTES) {
    return json(res, 413, { error: def.curto + ' grande demais (máximo 150 MB).' });
  }
  limparEnviosVelhos();
  // Retomada: mesma variante + nome + tamanho + data do arquivo = mesma
  // sessão, aproveitando os pedaços que já chegaram.
  let achada = null;
  try {
    for (const nome of fs.readdirSync(ENVIOS_DIR)) {
      const lida = lerSessaoEnvio(nome);
      if (lida && !lida.sessao.concluido &&
          lida.sessao.variante === variante &&
          lida.sessao.nomeOriginal === nomeOriginal &&
          lida.sessao.tamanho === tamanho &&
          lida.sessao.modificado === modificado) { achada = lida; break; }
    }
  } catch { /* sem envios anteriores */ }
  if (!achada) {
    const id = crypto.randomBytes(12).toString('hex');
    const sessao = {
      id, variante, nomeOriginal, tamanho, modificado,
      pedacos: Math.ceil(tamanho / PEDACO_BYTES),
      criadoEm: Date.now(), concluido: false
    };
    const dir = caminhoEnvio(id);
    salvarSessaoEnvio(dir, sessao);
    achada = { dir, sessao };
  }
  return json(res, 200, {
    ok: true,
    id: achada.sessao.id,
    tamanhoPedaco: PEDACO_BYTES,
    pedacos: achada.sessao.pedacos,
    recebidos: pedacosRecebidos(achada.dir, achada.sessao)
  });
}
async function receberPedaco(req, res, variante, url) {
  const def = APK_VARIANTES[variante];
  const lida = lerSessaoEnvio(url.searchParams.get('id'));
  const indice = Number(url.searchParams.get('indice'));
  if (!lida || lida.sessao.variante !== variante || lida.sessao.concluido) {
    req.resume();
    return json(res, 404, {
      error: 'Esse envio não existe mais (o servidor pode ter reiniciado). ' +
        'Toca em Enviar de novo que ele recomeça.'
    });
  }
  if (!Number.isInteger(indice) || indice < 0 || indice >= lida.sessao.pedacos) {
    req.resume();
    return json(res, 400, { error: 'Pedaço inválido do envio. Toca em Enviar de novo.' });
  }
  const esperado = tamanhoPedaco(lida.sessao, indice);
  const temporario = path.join(lida.dir,
    '.pedaco-' + indice + '-' + crypto.randomBytes(4).toString('hex') + '.tmp');
  let tamanho = 0;
  const contador = new Transform({
    transform(parte, _enc, cb) {
      tamanho += parte.length;
      if (tamanho > esperado) return cb(new Error('pedaco-grande'));
      cb(null, parte);
    }
  });
  try {
    await pipeline(req, contador, fs.createWriteStream(temporario));
  } catch (e) {
    try { fs.unlinkSync(temporario); } catch { /* já sumiu */ }
    console.error('Erro no pedaço ' + indice + ' do ' + def.curto + ':', e && e.message);
    return json(res, 400, {
      error: 'O pedaço ' + (indice + 1) + ' de ' + lida.sessao.pedacos +
        ' não chegou inteiro. Toca em Enviar de novo que continua de onde parou.'
    });
  }
  if (tamanho !== esperado) {
    try { fs.unlinkSync(temporario); } catch { /* já sumiu */ }
    return json(res, 400, {
      error: 'O pedaço ' + (indice + 1) + ' chegou cortado (' + tamanho +
        ' de ' + esperado + ' bytes). Toca em Enviar de novo que continua.'
    });
  }
  fs.renameSync(temporario, path.join(lida.dir, 'pedaco-' + indice));
  return json(res, 200, {
    ok: true, indice,
    recebidos: pedacosRecebidos(lida.dir, lida.sessao).length,
    pedacos: lida.sessao.pedacos
  });
}
// Confere a assinatura do arquivo já montado: APK = ZIP + AndroidManifest;
// EXE = MZ + PE. Lê só o começo/fim, nunca o arquivo inteiro.
function validarArquivoJogo(variante, caminho, tamanho) {
  const fd = fs.openSync(caminho, 'r');
  try {
    const primeiros = Buffer.alloc(4);
    fs.readSync(fd, primeiros, 0, 4, 0);
    if (variante === 'exe') {
      if (tamanho <= 1024 || primeiros[0] !== 0x4d || primeiros[1] !== 0x5a) return false;
      const cab = Buffer.alloc(64);
      fs.readSync(fd, cab, 0, 64, 0);
      const deslocamentoPe = cab.readUInt32LE(0x3c);
      if (deslocamentoPe <= 0 || deslocamentoPe + 4 > tamanho) return false;
      const sig = Buffer.alloc(4);
      fs.readSync(fd, sig, 0, 4, deslocamentoPe);
      return sig[0] === 0x50 && sig[1] === 0x45 && sig[2] === 0x00 && sig[3] === 0x00;
    }
    const ehZip = primeiros[0] === 0x50 && primeiros[1] === 0x4b &&
      primeiros[2] === 0x03 && primeiros[3] === 0x04;
    if (!ehZip) return false;
    const ler = Math.min(tamanho, 4 * 1024 * 1024);
    const buf = Buffer.alloc(ler);
    fs.readSync(fd, buf, 0, ler, tamanho - ler);
    return buf.includes('AndroidManifest.xml');
  } finally { fs.closeSync(fd); }
}
async function finalizarEnvio(req, res, variante) {
  const def = APK_VARIANTES[variante];
  const corpo = await lerCorpo(req);
  const lida = lerSessaoEnvio(corpo.id);
  if (!lida || lida.sessao.variante !== variante) {
    return json(res, 404, {
      error: 'Esse envio não existe mais (o servidor pode ter reiniciado). ' +
        'Toca em Enviar de novo que ele recomeça.'
    });
  }
  const { dir, sessao } = lida;
  if (sessao.concluido) {
    // Repetição do "finalizar" (rede caiu na resposta): já está no site.
    return json(res, 200, {
      ok: true,
      aviso: '✅ ' + def.curto + ' já está no site e dá pra baixar.',
      apks: estadoApks()
    });
  }
  const recebidos = pedacosRecebidos(dir, sessao);
  if (recebidos.length !== sessao.pedacos) {
    return json(res, 409, {
      error: 'Ainda faltam pedaços (' + recebidos.length + ' de ' +
        sessao.pedacos + '). Toca em Enviar de novo que continua de onde parou.',
      recebidos
    });
  }
  fs.mkdirSync(APK_DIR, { recursive: true });
  const temporario = path.join(APK_DIR,
    '.montando-' + variante + '-' + crypto.randomBytes(6).toString('hex') + '.tmp');
  try {
    const saida = fs.createWriteStream(temporario);
    saida.setMaxListeners(0); // um pipeline por pedaço, todos na mesma saída
    for (let i = 0; i < sessao.pedacos; i++) {
      await pipeline(fs.createReadStream(path.join(dir, 'pedaco-' + i)), saida,
        { end: false });
    }
    await new Promise((resolve, reject) => {
      saida.end(err => err ? reject(err) : resolve());
    });
  } catch (e) {
    try { fs.unlinkSync(temporario); } catch { /* já sumiu */ }
    console.error('Erro ao montar o ' + def.curto + ':', e && e.message);
    return json(res, 500, {
      error: 'Não consegui juntar os pedaços no servidor. Toca em Enviar ' +
        'de novo — os pedaços que já chegaram ficam guardados.'
    });
  }
  const tamanho = statSeguro(temporario) ? fs.statSync(temporario).size : 0;
  if (tamanho !== sessao.tamanho || !validarArquivoJogo(variante, temporario, tamanho)) {
    try { fs.unlinkSync(temporario); } catch { /* já sumiu */ }
    fs.rmSync(dir, { recursive: true, force: true });
    return json(res, 400, {
      error: 'Isso não parece um ' + def.curto + ' de verdade. Envia o arquivo ' +
        def.arquivo + ' do jogo.'
    });
  }
  // Troca atômica: o download nunca serve arquivo pela metade.
  fs.renameSync(temporario, path.join(APK_DIR, def.arquivo));
  const vaiGuardar = !!GITHUB_TOKEN && tamanho <= APK_GITHUB_MAX_BYTES;
  const meta = lerMetaApk();
  meta[variante] = {
    nomeOriginal: sessao.nomeOriginal,
    tamanho,
    enviadoEm: new Date().toISOString(),
    envioId: sessao.id,
    guardadoNoGithub: false,
    guardando: vaiGuardar,
    erroGuardar: GITHUB_TOKEN
      ? (vaiGuardar ? null
        : 'Arquivo grande demais pra guardar no repositório (máximo ~90 MB). ' +
          'Ele já dá pra baixar, mas some se o site reiniciar.')
      : 'Sem o GITHUB_TOKEN cadastrado no Render, o arquivo some se o site ' +
        'reiniciar ou atualizar — aí é só enviar de novo aqui no painel.'
  };
  salvarMetaApk(meta);
  sessao.concluido = true;
  salvarSessaoEnvio(dir, sessao);
  for (let i = 0; i < sessao.pedacos; i++) {
    try { fs.unlinkSync(path.join(dir, 'pedaco-' + i)); } catch { /* já sumiu */ }
  }
  // Responde já (arquivo baixável) e guarda no repositório em segundo plano.
  if (vaiGuardar) agendarGuardarNoGithub(variante, sessao.id);
  const aviso = vaiGuardar
    ? '✅ ' + def.curto + ' enviado e já dá pra baixar aqui no site! ' +
      'Guardando no repositório em segundo plano pra não sumir no reinício…'
    : '⚠️ ' + def.curto + ' enviado e já dá pra baixar. ' + meta[variante].erroGuardar;
  return json(res, 200, { ok: true, aviso, apks: estadoApks() });
}

async function removerApk(req, res, variante) {
  const def = APK_VARIANTES[variante];
  const meta = lerMetaApk();
  const antes = apkAtual(variante);
  const tinhaGuardado = !!(antes.meta.guardadoNoGithub || antes.origem === 'repositorio');
  try { fs.unlinkSync(path.join(APK_DIR, def.arquivo)); } catch { /* não tinha */ }
  let aviso = '🗑️ ' + def.curto + ' removido. O botão de baixar voltou pra "em breve".';
  if (GITHUB_TOKEN) {
    try {
      await apagarApkDoGithub(variante);
    } catch (e) {
      console.error('Erro ao apagar ' + def.curto + ' do GitHub:', e.message);
      aviso = '⚠️ Tirei o ' + def.curto + ' do site, mas não consegui apagar do repositório agora (' +
        e.message + '). Ele pode voltar num próximo deploy — tenta remover de novo depois.';
    }
  } else if (tinhaGuardado) {
    aviso = '⚠️ Tirei o ' + def.curto + ' desta versão do site, mas ele continua guardado no repositório e pode voltar num próximo deploy. Pra apagar de vez, cadastra o GITHUB_TOKEN no Render e remove de novo.';
  }
  // Lápide: mesmo se a cópia do repositório ainda estiver neste deploy,
  // o download para de servir o arquivo removido.
  if (tinhaGuardado || antes.origem === 'repositorio') {
    meta[variante] = { removido: true, enviadoEm: new Date().toISOString() };
  } else {
    delete meta[variante];
  }
  salvarMetaApk(meta);
  return json(res, 200, { ok: true, aviso, apks: estadoApks() });
}

// Download público direto do site, só pros dois nomes fixos (APK e EXE).
function servirApk(req, res, variante) {
  const atual = apkAtual(variante);
  if (!atual.caminho) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Arquivo ainda não enviado. Volta daqui a pouco!');
  }
  const etag = '"' + atual.stat.size + '-' + Math.floor(atual.stat.mtimeMs) + '"';
  res.setHeader('Content-Type', atual.def.tipoDownload);
  res.setHeader('Content-Disposition',
    'attachment; filename="' + atual.def.arquivo + '"');
  res.setHeader('Content-Length', atual.stat.size);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
  res.writeHead(200);
  if (req.method === 'HEAD') return res.end();
  const fluxo = fs.createReadStream(atual.caminho);
  fluxo.on('error', () => { try { res.destroy(); } catch { /* já fechou */ } });
  fluxo.pipe(res);
}

// ---- sessão do dono ----
const attempts = new Map();
const sessoesRevogadas = new Map();
const pedidosPorIp = new Map();
function cookies(header = '') {
  const out = {};
  for (const parte of String(header).split(';')) {
    const i = parte.indexOf('=');
    if (i < 1) continue;
    try { out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim()); }
    catch { out[parte.slice(0, i).trim()] = ''; } // cookie malformado não derruba
  }
  return out;
}
function equal(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function novoToken() {
  const body = Buffer.from(JSON.stringify({
    sub: OWNER_USERNAME,
    jti: crypto.randomBytes(16).toString('base64url'),
    exp: Date.now() + 8 * 60 * 60 * 1000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function tokenValido(value) {
  if (!value || typeof value !== 'string' || value.length > 500) return false;
  const p = value.split('.');
  if (p.length !== 2) return false;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(p[0]).digest('base64url');
  if (!equal(p[1], sig)) return false;
  if (sessoesRevogadas.has(crypto.createHash('sha256').update(value).digest('hex'))) return false;
  try {
    const d = JSON.parse(Buffer.from(p[0], 'base64url').toString());
    return d.sub === OWNER_USERNAME && typeof d.exp === 'number' && d.exp > Date.now();
  } catch { return false; }
}
function limparMapas() {
  const agora = Date.now();
  for (const [k, v] of attempts) if (agora - v.start > 10 * 60 * 1000 && v.blocked <= agora) attempts.delete(k);
  for (const [k, exp] of sessoesRevogadas) if (exp <= agora) sessoesRevogadas.delete(k);
  for (const [k, v] of pedidosPorIp) if (agora - v.start > 10 * 60 * 1000) pedidosPorIp.delete(k);
  while (attempts.size > 5000) attempts.delete(attempts.keys().next().value);
  while (pedidosPorIp.size > 5000) pedidosPorIp.delete(pedidosPorIp.keys().next().value);
}

// ---- respostas ----
function cabecalhos(res) {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    PRODUCAO ? 'upgrade-insecure-requests' : ''
  ].filter(Boolean).join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (PRODUCAO) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
function json(res, status, obj) {
  const corpo = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(corpo)
  });
  res.end(corpo);
}
function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let tamanho = 0;
    const partes = [];
    req.on('data', c => {
      tamanho += c.length;
      if (tamanho > 32 * 1024) { reject(new Error('grande')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => {
      if (!partes.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(partes).toString('utf8'))); }
      catch { reject(new Error('invalido')); }
    });
    req.on('error', reject);
  });
}
function ipDe(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim().slice(0, 60);
  return req.socket.remoteAddress || 'unknown';
}
function ehDono(req) { return tokenValido(cookies(req.headers.cookie).owner_session); }

// Código de pedido imprevisível: BC- + 10 caracteres de alfabeto sem
// letras/números que confundem (sem 0/O, 1/I/L).
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function novoCodigo(pedidos) {
  for (let tentativa = 0; tentativa < 50; tentativa++) {
    const bytes = crypto.randomBytes(10);
    let codigo = 'BC-';
    for (const b of bytes) codigo += ALFABETO[b % ALFABETO.length];
    if (!pedidos.some(p => p.codigo === codigo)) return codigo;
  }
  return 'BC-' + crypto.randomBytes(8).toString('hex').toUpperCase();
}
const NICK_RE = /^[A-Za-z0-9_.-]{3,20}$/;

async function rotaApi(req, res, url) {
  const caminho = url.pathname;

  if (caminho === '/api/publico' && req.method === 'GET') {
    const d = lerDados();
    const apks = estadoApks();
    return json(res, 200, {
      links: d.links,
      apks: {
        mobile: { disponivel: apks.mobile.disponivel, tamanho: apks.mobile.tamanho },
        exe: { disponivel: apks.exe.disponivel, tamanho: apks.exe.tamanho }
      },
      pixConfigurado: !!d.pixKey,
      pacotes: PACOTES,
      addons: d.addons.map(a => ({
        nome: a.ativo ? a.nome : a.rotulo,
        descricao: a.ativo ? a.descricao : '',
        centavos: a.ativo ? a.centavos : 0,
        ativo: a.ativo
      })),
      novidades: d.novidades
    });
  }

  if (caminho === '/api/pedidos' && req.method === 'POST') {
    limparMapas();
    const ip = ipDe(req), agora = Date.now();
    let limite = pedidosPorIp.get(ip) || { count: 0, start: agora };
    if (agora - limite.start > 10 * 60 * 1000) limite = { count: 0, start: agora };
    if (limite.count >= 10) {
      return json(res, 429, { error: 'Muitos pedidos seguidos. Aguarde alguns minutos.' });
    }
    const corpo = await lerCorpo(req);
    const nick = texto(corpo.nick, 20).trim();
    if (!NICK_RE.test(nick)) {
      return json(res, 400, { error: 'Nick inválido. Use o nick exato do jogo (3 a 20 letras, números, _ . -).' });
    }
    const dados = lerDados();
    if (!dados.pixKey) {
      return json(res, 409, { error: 'Recarga em breve: o dono ainda não cadastrou a chave Pix.' });
    }
    let pedido;
    if (corpo.tipo === 'addon') {
      const i = corpo.addon;
      if (!Number.isInteger(i) || i < 0 || i > 2) {
        return json(res, 400, { error: 'Addon inválido.' });
      }
      const addon = dados.addons[i];
      if (!addon.ativo) return json(res, 409, { error: 'Esse addon ainda está em breve.' });
      if (corpo.centavos !== undefined && corpo.centavos !== addon.centavos) {
        return json(res, 400, { error: 'Preço diferente do site. Atualize a página e tente de novo.' });
      }
      pedido = {
        codigo: novoCodigo(dados.pedidos), tipo: 'addon', nick,
        item: addon.nome, moedas: 0, centavos: addon.centavos,
        status: 'pendente', criadoEm: new Date().toISOString()
      };
    } else if (corpo.tipo === 'recarga') {
      const pacote = PACOTES.find(p => p.id === corpo.pacote);
      if (!pacote) return json(res, 400, { error: 'Pacote inválido.' });
      if (corpo.centavos !== undefined && corpo.centavos !== pacote.centavos) {
        return json(res, 400, { error: 'Preço diferente do site. Atualize a página e tente de novo.' });
      }
      pedido = {
        codigo: novoCodigo(dados.pedidos), tipo: 'recarga', nick,
        item: pacote.moedas + ' moedas de ouro', moedas: pacote.moedas,
        centavos: pacote.centavos, status: 'pendente',
        criadoEm: new Date().toISOString()
      };
    } else {
      return json(res, 400, { error: 'Tipo de pedido inválido.' });
    }
    limite.count++;
    pedidosPorIp.set(ip, limite);
    dados.pedidos.unshift(pedido);
    try { salvarDados(dados); }
    catch (e) {
      console.error('Erro ao salvar pedido:', e.message);
      return json(res, 500, { error: 'Não foi possível criar o pedido. Tente de novo.' });
    }
    return json(res, 201, {
      pedido: {
        codigo: pedido.codigo, tipo: pedido.tipo, nick: pedido.nick,
        item: pedido.item, centavos: pedido.centavos, status: pedido.status
      },
      pixKey: dados.pixKey
    });
  }

  const consulta = caminho.match(/^\/api\/pedidos\/([A-Za-z0-9-]{4,30})$/);
  if (consulta && req.method === 'GET') {
    const codigo = consulta[1].toUpperCase();
    const pedido = lerDados().pedidos.find(p => p.codigo === codigo);
    if (!pedido) return json(res, 404, { error: 'Pedido não encontrado. Confira o código.' });
    // Só o status: nada de nick, valor ou dados de outros pedidos.
    return json(res, 200, { codigo: pedido.codigo, status: pedido.status });
  }

  if (caminho === '/api/owner/login' && req.method === 'POST') {
    limparMapas();
    const ip = ipDe(req), agora = Date.now();
    let a = attempts.get(ip) || { count: 0, start: agora, blocked: 0 };
    if (agora - a.start > 10 * 60 * 1000) a = { count: 0, start: agora, blocked: 0 };
    if (a.blocked > agora) return json(res, 429, { error: 'Muitas tentativas. Aguarde 10 minutos.' });
    const corpo = await lerCorpo(req);
    const username = texto(corpo.username, 100);
    const password = texto(corpo.password, 500);
    if (!equal(username, OWNER_USERNAME) || !equal(password, OWNER_PASSWORD)) {
      a.count++;
      if (a.count >= 8) a.blocked = agora + 10 * 60 * 1000;
      attempts.set(ip, a);
      return setTimeout(() => json(res, 401, { error: 'Usuário ou senha incorretos.' }), 300);
    }
    attempts.delete(ip);
    res.setHeader('Set-Cookie',
      'owner_session=' + novoToken() + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' +
      (8 * 60 * 60) + (PRODUCAO ? '; Secure' : ''));
    return json(res, 200, { authenticated: true });
  }
  if (caminho === '/api/owner/me' && req.method === 'GET') {
    return json(res, 200, { authenticated: ehDono(req) });
  }
  if (caminho === '/api/owner/logout' && req.method === 'POST') {
    const atual = cookies(req.headers.cookie).owner_session;
    if (atual) {
      sessoesRevogadas.set(
        crypto.createHash('sha256').update(atual).digest('hex'),
        Date.now() + 8 * 60 * 60 * 1000
      );
    }
    res.setHeader('Set-Cookie',
      'owner_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' + (PRODUCAO ? '; Secure' : ''));
    return json(res, 200, { ok: true });
  }

  if (caminho.startsWith('/api/owner/')) {
    if (!ehDono(req)) { req.resume(); return json(res, 401, { error: 'Entre no painel do dono.' }); }

    if (caminho === '/api/owner/apks' && req.method === 'GET') {
      return json(res, 200, estadoApks());
    }
    const rotaEnvio = caminho.match(/^\/api\/owner\/apk\/(mobile|exe)\/(iniciar|pedaco|finalizar)$/);
    if (rotaEnvio && req.method === 'POST') {
      if (rotaEnvio[2] === 'iniciar') return iniciarEnvio(req, res, rotaEnvio[1]);
      if (rotaEnvio[2] === 'pedaco') return receberPedaco(req, res, rotaEnvio[1], url);
      return finalizarEnvio(req, res, rotaEnvio[1]);
    }
    const rotaApk = caminho.match(/^\/api\/owner\/apk\/(mobile|exe)$/);
    if (rotaApk && req.method === 'DELETE') return removerApk(req, res, rotaApk[1]);

    if (caminho === '/api/owner/dados' && req.method === 'GET') {
      return json(res, 200, lerDados());
    }
    if (caminho === '/api/owner/config' && req.method === 'POST') {
      const corpo = await lerCorpo(req);
      const dados = lerDados();
      const links = {};
      for (const k of LINK_KEYS) {
        const u = limpaUrl(corpo.links && corpo.links[k]);
        if (u === null) {
          return json(res, 400, { error: 'Link inválido no campo ' + k + '. Use um endereço que comece com https://' });
        }
        links[k] = u;
      }
      const pixKey = texto(corpo.pixKey, 140).trim();
      if (/[\u0000-\u001f\u007f]/.test(pixKey)) {
        return json(res, 400, { error: 'Chave Pix inválida.' });
      }
      const addons = [0, 1, 2].map(i => {
        const a = Array.isArray(corpo.addons) ? corpo.addons[i] : null;
        const preco = a && typeof a.preco === 'number' ? a.preco : NaN;
        return limparAddon({
          nome: a && a.nome,
          descricao: a && a.descricao,
          centavos: Number.isFinite(preco) ? Math.round(preco * 100) : 0,
          ativo: !!(a && a.ativo)
        }, i);
      });
      for (let i = 0; i < 3; i++) {
        const bruto = Array.isArray(corpo.addons) ? corpo.addons[i] : null;
        if (bruto && bruto.ativo && !addons[i].ativo) {
          return json(res, 400, { error: 'Pra ativar o ' + addons[i].rotulo + ', bota nome e preço maior que zero.' });
        }
      }
      dados.links = links;
      dados.pixKey = pixKey;
      dados.addons = addons;
      dados.novidades = (Array.isArray(corpo.novidades) ? corpo.novidades : [])
        .map(limparNovidade).filter(Boolean).slice(0, 50);
      try { salvarDados(dados); }
      catch (e) {
        console.error('Erro ao salvar config:', e.message);
        return json(res, 500, { error: 'Não foi possível salvar. Tente de novo.' });
      }
      return json(res, 200, { ok: true, dados });
    }
    const acaoPedido = caminho.match(/^\/api\/owner\/pedidos\/([A-Za-z0-9-]{4,30})$/);
    if (acaoPedido && req.method === 'POST') {
      const corpo = await lerCorpo(req);
      if (corpo.acao !== 'confirmar' && corpo.acao !== 'recusar') {
        return json(res, 400, { error: 'Ação inválida.' });
      }
      const dados = lerDados();
      const pedido = dados.pedidos.find(p => p.codigo === acaoPedido[1].toUpperCase());
      if (!pedido) return json(res, 404, { error: 'Pedido não encontrado.' });
      pedido.status = corpo.acao === 'confirmar' ? 'confirmado' : 'recusado';
      try { salvarDados(dados); }
      catch (e) {
        console.error('Erro ao salvar pedido:', e.message);
        return json(res, 500, { error: 'Não foi possível salvar. Tente de novo.' });
      }
      const entrega = pedido.tipo === 'recarga'
        ? '/darouro ' + pedido.nick + ' ' + pedido.moedas
        : 'Libera o addon "' + pedido.item + '" pro nick ' + pedido.nick + ' no jogo.';
      return json(res, 200, { ok: true, pedido, entrega });
    }
  }

  return json(res, 404, { error: 'Não encontrado.' });
}

// Só estes arquivos são públicos (lista de permitidos, não de bloqueados).
const PUBLICOS = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8']};
const cacheArquivos = new Map();
function servirPublico(req, res, arquivo, tipo) {
  const caminho = path.join(__dirname, arquivo);
  let stat;
  try { stat = fs.statSync(caminho); }
  catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Página não encontrada.'); }
  const etag = '"' + stat.size + '-' + Math.floor(stat.mtimeMs) + '"';
  res.setHeader('Content-Type', tipo);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('ETag', etag);
  res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
  let entrada = cacheArquivos.get(arquivo);
  if (!entrada || entrada.mtimeMs !== stat.mtimeMs) {
    const conteudo = fs.readFileSync(caminho);
    entrada = { mtimeMs: stat.mtimeMs, conteudo, gzip: zlib.gzipSync(conteudo, { level: 9 }) };
    cacheArquivos.set(arquivo, entrada);
  }
  if (!tipo.startsWith('image/') && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.writeHead(200);
    return res.end(entrada.gzip);
  }
  res.writeHead(200);
  res.end(entrada.conteudo);
}

const servidor = http.createServer(async (req, res) => {
  cabecalhos(res);
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch { res.writeHead(400); return res.end(); }
  try {
    if (url.pathname === '/healthz') return json(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return await rotaApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Método não permitido.');
    }
    if (url.pathname === '/baixar/BrasilCraft-Mobile.apk') return servirApk(req, res, 'mobile');
    if (url.pathname === '/baixar/BrasilCraft-PC.exe') return servirApk(req, res, 'exe');
    const alvo = PUBLICOS[url.pathname];
    if (alvo) return servirPublico(req, res, alvo[0], alvo[1]);
    const ultimo = url.pathname.split('/').pop() || '';
    if (!ultimo.includes('.')) return servirPublico(req, res, 'index.html', PUBLICOS['/'][1]);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Página não encontrada.');
  } catch (e) {
    if (e && e.message === 'grande') return json(res, 413, { error: 'Dados grandes demais.' });
    if (e && e.message === 'invalido') return json(res, 400, { error: 'Dados inválidos.' });
    console.error('Erro:', e && e.message);
    if (!res.headersSent) json(res, 500, { error: 'Algo deu errado. Tente de novo.' });
  }
});
servidor.listen(PORT, () => {
  console.log('Brasilcraft (site) ativo na porta ' + PORT);
  try { retomarGuardasPendentes(); }
  catch (e) { console.error('Erro ao retomar guardas:', e.message); }
});
