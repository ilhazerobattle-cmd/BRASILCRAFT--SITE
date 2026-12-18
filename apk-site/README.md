# BrasilCraft Site — APK do site

App Android do site **brasilcraft-site.onrender.com**: abre o site direto no
celular, sem navegador, com Painel do dono, login salvo, envio de APK/.exe
pelo painel e download dos botões Baixar APK/EXE pra pasta Downloads.

- Pacote: `com.gilberto.brasilcraftsite`
- Versão: `1.0 site-apk 18/12` (versionCode 1)
- Precisa de internet: o app carrega o site ao vivo.
  **Atualizou o site, o app já mostra o novo, sem reinstalar nada.**

## Como atualizar o APK (quando precisar)

1. No `build_apk.py`, suba o `VERSION_CODE` (1 → 2 → 3…) e ajuste o
   `VERSION_NAME`.
2. Rode `python3 build_apk.py` (usa a toolchain em `~/workspace/android-toolchain`
   e a chave `brasilcraft-site.keystore` — sempre a mesma chave!).
3. Instale o `BrasilCraft-Site.apk` novo **por cima** do antigo no celular:
   mesmo pacote + mesma assinatura = login e dados ficam, nada apaga.

Nunca troque o pacote nem a chave, senão o celular trata como outro app.
