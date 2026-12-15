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
    return json(res, 200, {
      links: d.links,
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
    if (!ehDono(req)) return json(res, 401, { error: 'Entre no painel do dono.' });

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
servidor.listen(PORT, () => console.log('Brasilcraft (site) ativo na porta ' + PORT));
