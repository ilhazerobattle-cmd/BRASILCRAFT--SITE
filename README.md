# Site do Brasilcraft

Site oficial do Brasilcraft: divulgação, **recarga Pix** de moedas de ouro,
**loja de addons**, novidades e painel do dono. Marca: `brasilcraft-site-v2-visual · 15/12`.

- JOGAR leva pro servidor do jogo (brasilcraft-beta.onrender.com).
- BAIXAR APK, Instagram e Discord são links que o dono cadastra no painel
  (sem link, o botão fica "em breve" / escondido).
- Recarga: R$2→50, R$4→110, R$5→190, R$6→300 moedas de ouro. O jogador
  bota o nick, gera um pedido com código, paga na chave Pix do dono e o
  dono confirma no painel e entrega no jogo com `/darouro <nick> <quantidade>`.
  **Sem integração bancária**: a confirmação é manual, pelo dono.
- Addons: o primeiro já nasce à venda — **Sobrevivência no Oceano** (R$ 2:
  pescaria, sede e purificar água) — e os outros 2 espaços ficam "em breve".
  No painel o dono edita nome, descrição e preço de cada um.

## Como botar no ar (passo a passo)

1. Cria um repositório novo no GitHub chamado **Brasilcraft-site**.
2. Sobe todos os arquivos desta pasta pra esse repositório
   (menos `data/` e `.env`, que nem existem aqui).
3. No Render: **New → Blueprint**, escolhe o repositório Brasilcraft-site.
   O `render.yaml` já cria o serviço `brasilcraft-site` (Node, plano free).
4. Quando o Render pedir, cadastra a **OWNER_PASSWORD**: uma senha longa,
   só do painel do site. **Nunca manda essa senha no chat nem no GitHub.**
   O usuário do painel é `IIBERTOX` e o `SESSION_SECRET` o Render gera sozinho.
5. Espera o deploy terminar (ou aperta **Manual Deploy → Deploy latest commit**).
6. Abre o site, vai em **Painel do dono**, entra e cadastra:
   tua **chave Pix**, o link do APK, Instagram/Discord e os addons quando quiser.
   Sem chave Pix cadastrada, a recarga mostra "em breve" pros jogadores.
7. Testa no celular: marca `brasilcraft-site-v2-visual · 15/12` no rodapé,
   botões JOGAR/BAIXAR APK na primeira tela e um pedido de teste.

## Avisos honestos

- **Render grátis tem disco temporário**: pedidos, addons, chave Pix, links
  e novidades salvos pelo painel **podem sumir num deploy novo ou reinício**
  do serviço. O código do pedido guardado pelo jogador é a prova dele —
  se um pedido sumir do painel, confirma pelo código que ele te mostrar.
- Pra atualizar o site depois: sobe os arquivos novos no GitHub e faz
  **1 Manual Deploy** no Render. Depois fecha e abre o site no celular.
- Proteção: só a página, o estilo e o script são públicos (arquivos
  internos respondem 404), login do dono trava após 8 senhas erradas,
  preço vem sempre do servidor e pedido só se consulta com o código exato.
  Nenhum site é 100% impossível de hackear — usa uma senha longa e única.

## Rodar no computador (opcional)

```bash
OWNER_USERNAME=IIBERTOX OWNER_PASSWORD=uma-senha-longa \
SESSION_SECRET=um-segredo-bem-longo-com-mais-de-32-caracteres npm start
```
