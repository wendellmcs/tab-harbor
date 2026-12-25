# Tab Harbor

[English](README.md) · **Português**

Extensão para Chrome e Edge que acha qualquer aba, sessão ou ação em uma busca só. Também separa as abas em espaços de trabalho, guarda as esquecidas, controla vídeos e bloqueia anúncios. Tudo fica no seu navegador: não há conta, servidor nem telemetria.

<p>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/pt_BR/all-dark.png"><img src="docs/pt_BR/all-light.png" width="32%" alt="Uma lista com as abas abertas, os outros espaços e ações sugeridas, abaixo do campo de busca"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/pt_BR/spaces-dark.png"><img src="docs/pt_BR/spaces-light.png" width="32%" alt="Espaços: o que está nesta janela e outros dois à espera"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/pt_BR/video-dark.png"><img src="docs/pt_BR/video-light.png" width="32%" alt="Controles de vídeo: posição, velocidade, repetição de trecho, janela flutuante e volume extra"></picture>
</p>

## Instalar

Precisa do Chrome ou do Edge na versão 123 ou mais nova, no Windows ou no Mac.

1. Nesta página, clique em **Code** e depois em **Download ZIP**.
2. Extraia o arquivo em uma pasta que você não vai mover nem apagar, como `Documentos/tab-harbor`. O navegador lê a extensão dessa pasta toda vez que abre.
3. Carregue a pasta no navegador:

   | | Chrome | Edge |
   |---|---|---|
   | Abra | `chrome://extensions` | `edge://extensions` |
   | Ligue | **Modo do desenvolvedor** | **Modo do desenvolvedor** |
   | Clique em | **Carregar sem compactação** | **Carregar sem pacote** |

4. Escolha a pasta que contém o arquivo `manifest.json`.
5. Clique no ícone de quebra-cabeça da barra do navegador e fixe o Tab Harbor.

O Chrome pode avisar que não consegue conferir a origem da extensão. O aviso aparece porque ela não veio da loja.

## Atualizar

1. Em **Configurações → Dados**, clique em **Exportar tudo**. É a sua cópia de segurança.
2. Baixe o ZIP novo e substitua os arquivos **na mesma pasta** de antes.
3. Na página de extensões, clique no botão de recarregar do Tab Harbor. Sem isso, o código antigo pode continuar rodando.

O navegador identifica a extensão pelo caminho da pasta. Se você carregar outra pasta, ela começa vazia; nesse caso, importe a cópia em **Configurações → Dados**. Remover a extensão apaga tudo o que ela guardou.

As sessões e as preferências das versões 1.x e 2.0 continuam quando você atualiza na mesma pasta.

## O que ela faz

**Uma busca só.** Escreva parte do título e tecle Enter para ir até a aba. O mesmo campo acha sessões, espaços, páginas do arquivo e ações: experimente `duplicadas`, `salvar` ou `vídeo 1,5`. Comece com `>` para ver só as ações. Nas abas, `site:exemplo.com` limita a um site e `-palavra` exclui.

**Barra de endereço.** Escreva `th`, aperte espaço e busque dali mesmo, sem abrir a extensão.

**Abas**
- Arraste para mudar a ordem ou para passar a aba de um grupo ou de uma janela para outra. Também dá pelo teclado.
- Mude o nome e a cor dos grupos do navegador, recolha, feche ou salve um grupo como sessão.
- Feche as duplicadas, suspenda para liberar memória, silencie, fixe e ordene por título, site ou uso recente.
- Selecione várias abas e aja em todas de uma vez.
- Reabra o que fechou, escolhendo em uma lista.

**Espaços.** Um espaço junta as abas de um assunto, com nome e cor. Ao trocar, as abas atuais vão para uma janela minimizada e as outras entram no lugar. Nada fecha nem recarrega, então o que você digitou continua lá.

**Sessões**
- Guarde uma janela ou todas, com as abas fixadas e os grupos.
- Acrescente ou tire abas, junte duas sessões ou atualize uma com as abas de agora.
- Busque dentro das sessões e abra uma inteira ou só uma página.
- As cópias automáticas saem a cada 10 minutos, quando algo mudou. As 10 últimas ficam.

**Arquivo.** Vem desligado. Fecha as abas sem uso há 3, 7, 14 ou 30 dias e guarda as páginas em uma lista com busca. Ficam de fora as fixadas, as que tocam som, as de grupos e as de outros espaços.

**Vídeo**
- Mude a velocidade por botões, controle deslizante ou valores prontos que você escolhe, e faça a extensão lembrar a de cada site.
- Pule 10 segundos, repita um trecho, abra em janela flutuante e aumente o volume até 400%.
- Ela pergunta antes de acelerar algo que parece transmissão ao vivo.

**Bloqueio.** Barra cerca de 3.900 domínios de anúncios e rastreadores, da lista AdAway. Você pode acrescentar outros, criar exceções e pausar em um site.

**Painel lateral.** Abra o menu no canto de baixo, à esquerda, e escolha **Abrir no painel lateral** para manter o Tab Harbor à vista enquanto troca de aba.

A extensão segue o idioma do navegador, em português ou inglês, e tem tema claro, escuro e automático.

## Atalhos

| Ação | Windows | Mac |
|---|---|---|
| Abrir o Tab Harbor | Alt + Shift + A | Option + Shift + A |
| Vídeo mais rápido | Alt + Shift + ↑ | Option + Shift + ↑ |
| Vídeo mais devagar | Alt + Shift + ↓ | Option + Shift + ↓ |
| Vídeo em velocidade normal | Alt + Shift + 0 | Option + Shift + 0 |

Com o Tab Harbor aberto:

| Ação | Windows | Mac |
|---|---|---|
| Fazer o que está escrito no rodapé | Enter | Return |
| Ver as ações da linha marcada | Ctrl + K | ⌘ + K |
| Trocar de lista | Ctrl + 1 a 5 | ⌘ + 1 a 5 |
| Vídeo e Bloqueio | Ctrl + 6 e 7 | ⌘ + 6 e 7 |
| Mover a aba para cima ou para baixo | Alt + ↑ ou ↓ | Option + ↑ ou ↓ |
| Ver todos os atalhos | ? | ? |

Outras ações, como salvar a janela e fechar duplicadas, também aceitam atalho. Defina em **Configurações → Atalhos**.

## Permissões

| Permissão | Para quê |
|---|---|
| `tabs`, `tabGroups` | listar, mover e agrupar abas |
| `sessions` | reabrir abas fechadas |
| `storage` | guardar seus dados neste navegador |
| `alarms` | fazer a cópia automática e procurar abas esquecidas |
| `favicon` | mostrar o ícone de cada site |
| `activeTab`, `scripting` | controlar o vídeo da aba em que você abriu a extensão |
| `declarativeNetRequest` | bloquear os domínios da lista |
| `sidePanel` | abrir no painel lateral |
| Acesso a sites (opcional) | lembrar a velocidade de um site, ou aplicar a velocidade padrão em todos |

A extensão não recebe acesso a nenhum site na instalação. Quando você liga **Lembrar neste site**, o navegador pede acesso só àquele site. O acesso a todos os sites só é pedido se você ligar **Aplicar a velocidade padrão em todos os sites**.

## Limites

- **Páginas protegidas.** O navegador não deixa nenhuma extensão agir em `chrome://`, `edge://` e nas lojas de extensões.
- **Vídeo incorporado de outro site.** Um player do site B dentro de uma página do site A pode não ser alcançado. Abra o vídeo no site dele.
- **Volume extra.** Só funciona quando o site permite ler o áudio. Nos outros, o controle fica desligado e explica o motivo.
- **Transmissão ao vivo.** A detecção é uma estimativa e erra nos dois sentidos.
- **Sites que insistem na própria velocidade.** A extensão reaplica a sua algumas vezes e depois desiste, para não travar o player.
- **Bloqueio.** É básico e não substitui um bloqueador completo. A lista só muda quando você atualiza a extensão.
- **Sessões e arquivo.** Só páginas `http` e `https` reabrem, e o que você digitou em formulários não volta. O mesmo vale para um espaço depois de fechar o navegador.

## Desenvolvimento

JavaScript puro, sem instalação de pacotes nem etapa de compilação. Os testes pedem Node 22.4 ou mais novo.

```sh
node tests/specs-node.mjs                   # testes de unidade
node tests/e2e-cdp.mjs                      # Chrome e Edge de verdade, ao mesmo tempo
node tests/e2e-cdp.mjs --browser=chrome     # só um deles
node tests/bench.mjs                        # medidas de velocidade
node tools/package.mjs                      # gera dist/tab-harbor-<versão>.zip
node tools/screenshots.mjs                  # refaz as imagens de docs/
node tools/update-filters.mjs               # baixa de novo a lista AdAway
```

Os testes no navegador usam um perfil temporário e páginas locais: não tocam no seu perfil nem na internet. Se o navegador estiver fora do lugar padrão, defina `CHROME_PATH` ou `EDGE_PATH`.

| Pasta | Conteúdo |
|---|---|
| `ui/`, `styles/` | telas do popup e do painel lateral |
| `lib/` | regras e serviços, sem tela |
| `content/` | controle do vídeo dentro da página |
| `rules/` | lista do bloqueio |
| `_locales/` | textos em cada idioma |

## Licença

[MIT](LICENSE). A fonte e a lista de bloqueio vêm de outros projetos: veja [THIRD_PARTY.md](THIRD_PARTY.md).
