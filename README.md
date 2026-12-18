# Site do Brasilcraft

Site oficial do Brasilcraft: divulgação, **recarga Pix** de moedas de ouro,
**loja de addons**, novidades e painel do dono. Marca: `brasilcraft-site-exe-envio · 18/12`.

- JOGAR leva pro servidor do jogo (brasilcraft-beta.onrender.com).
- **Baixar sem link**: no painel do dono, seção **📱💻 Baixar o jogo**, o dono
  envia direto o **.apk do celular** e o **.exe do PC** (APK pra PC saiu).
  O jogador baixa aqui do site pelos botões **APK CELULAR** / **EXE PC** da
  primeira tela, com o tamanho do arquivo. Sem arquivo enviado, o botão
  fica "em breve". O link antigo virou só reserva opcional. O envio vai
  **em pedaços de 4 MB com retomada** (se a rede cair, continua de onde
  parou) e guardar no repositório roda em segundo plano, sem derrubar o
  envio nem o servidor — o painel mostra guardando/guardado/não guardado.
- Instagram e Discord são links que o dono cadastra no painel
  (sem link, o botão fica escondido).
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
   tua **chave Pix**, Instagram/Discord e os addons quando quiser.
   Sem chave Pix cadastrada, a recarga mostra "em breve" pros jogadores.
7. Pra botar o jogo no site: **Painel do dono → 📱💻 Baixar o jogo** → escolhe
   o `BrasilCraft-Mobile.apk` no espaço do celular (e o `BrasilCraft-PC.exe`
   no espaço do PC) → **Enviar**. Pronto: o botão de
   baixar da primeira tela acende com o tamanho do arquivo.
8. **Pra o arquivo não sumir quando o site reinicia** (recomendado): cria um
   token fino no GitHub — Settings → Developer settings → Personal access
   tokens → Fine-grained tokens → Generate new token; em Repository access
   escolhe **só o repositório BRASILCRAFT--SITE**; em Permissions →
   Contents marca **Read and write**. Copia o token e cola no Render:
   serviço brasilcraft-site → Environment → adiciona `GITHUB_TOKEN` com o
   token → Save (o site reinicia sozinho). **Nunca manda o token no chat.**
   Com ele, cada arquivo enviado fica guardado no repositório (`apk/` e `downloads/`).
9. Testa no celular: marca `brasilcraft-site-exe-envio · 18/12` no rodapé,
   botões JOGAR/APK CELULAR/EXE PC na primeira tela e um pedido de teste.

## Avisos honestos

- **Render grátis tem disco temporário**: pedidos, addons, chave Pix, links
  e novidades salvos pelo painel **podem sumir num deploy novo ou reinício**
  do serviço. O código do pedido guardado pelo jogador é a prova dele —
  se um pedido sumir do painel, confirma pelo código que ele te mostrar.
  O **arquivo enviado** só sobrevive a reinício com o `GITHUB_TOKEN` cadastrado
  (passo 8); sem ele, o painel avisa e é só enviar o arquivo de novo.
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
