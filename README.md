# Tab Harbor

Extensão para Chrome e Edge que organiza abas, guarda sessões e controla a velocidade dos vídeos. Tudo fica no seu navegador: não há conta, servidor, telemetria nem dependência externa.

<p>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/tabs-dark.png"><img src="docs/tabs-light.png" width="32%" alt="Lista de abas agrupadas por site, com filtros e botões para fechar duplicadas e agrupar"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/sessions-dark.png"><img src="docs/sessions-light.png" width="32%" alt="Sessões salvas, com cópias automáticas"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/video-dark.png"><img src="docs/video-light.png" width="32%" alt="Controles de vídeo: posição, velocidade, repetição de trecho e volume extra"></picture>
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

O navegador identifica a extensão pelo caminho da pasta. Se você carregar outra pasta, ela começa vazia; nesse caso, importe a cópia em **Configurações → Dados**. Remover a extensão apaga as sessões e as preferências.

Quem usa a versão 1.x mantém as preferências e as sessões ao atualizar na mesma pasta.

## O que ela faz

**Busca.** O campo no topo procura abas, sessões e ações. Digite `duplicadas`, `salvar` ou `vídeo 1,5` e escolha o resultado. Comece com `>` para ver só as ações. Nas abas, `site:exemplo.com` limita a um site e `-palavra` exclui.

**Abas**
- Mostra as abas da janela atual ou de todas as janelas, por site ou na ordem do navegador.
- Filtra as fixadas, as duplicadas, as suspensas e as que estão com som.
- Fecha as abas repetidas de uma vez. As fixadas e a aba ativa ficam.
- Fecha, fixa, agrupa, suspende e move para outra janela uma aba ou várias selecionadas. Suspender libera memória e mantém a aba na barra.
- Silencia e duplica abas.
- Cria grupos do próprio navegador, inclusive um por site, e ordena por título, site ou uso recente.
- Reabre o que você fechou.

**Sessões**
- Guarda uma janela ou todas, com as abas fixadas e os grupos. Cabem 100 sessões salvas por você.
- Abre a sessão em janela nova ou na atual, ou só uma das abas.
- Faz cópias automáticas a cada 10 minutos, quando algo mudou, e guarda as 10 últimas.
- Exporta e importa em arquivo.

**Vídeo**
- Muda a velocidade por botões, controle deslizante ou velocidades prontas, que você edita.
- Lembra a velocidade de cada site que você escolher.
- Avança e volta 10 segundos, repete um trecho, abre em janela flutuante e aumenta o volume até 400%.
- Pergunta antes de acelerar algo que parece transmissão ao vivo.

**Bloqueio.** Barra os domínios de anúncios e rastreadores de uma lista pequena, que você completa. Dá para pausar em um site.

**Painel lateral.** O botão ao lado da engrenagem, no topo, abre o mesmo conteúdo na lateral da janela, onde ele continua enquanto você troca de aba.

Há tema claro, escuro e automático.

## Atalhos

| Ação | Windows | Mac |
|---|---|---|
| Abrir o Tab Harbor | Alt + Shift + A | Option + Shift + A |
| Vídeo mais rápido | Alt + Shift + ↑ | Option + Shift + ↑ |
| Vídeo mais devagar | Alt + Shift + ↓ | Option + Shift + ↓ |
| Vídeo em velocidade normal | Alt + Shift + 0 | Option + Shift + 0 |
| Trocar de seção, com o Tab Harbor aberto | Ctrl + 1 a 4 | ⌘ + 1 a 4 |
| Ir para a busca, com o Tab Harbor aberto | Ctrl + K | ⌘ + K |

Outras ações, como salvar a sessão e fechar duplicadas, também aceitam atalho. Defina em **Configurações → Atalhos**.

## Permissões

| Permissão | Para quê |
|---|---|
| `tabs`, `tabGroups` | listar, mover e agrupar abas |
| `sessions` | reabrir abas fechadas |
| `storage` | guardar sessões e preferências neste navegador |
| `alarms` | fazer a cópia automática |
| `favicon` | mostrar o ícone de cada site |
| `activeTab`, `scripting` | controlar o vídeo da aba em que você abriu a extensão |
| `declarativeNetRequest` | bloquear os domínios da lista |
| `sidePanel` | abrir no painel lateral |
| Acesso a sites (opcional) | lembrar a velocidade de um site, ou aplicar a velocidade padrão em todos |

A extensão não recebe acesso a nenhum site na instalação. Quando você marca **Lembrar neste site**, o navegador pede acesso só àquele site. O acesso a todos os sites só é pedido se você ligar **Aplicar a velocidade padrão em todos os sites**.

## Limites

- **Páginas protegidas.** O navegador não deixa nenhuma extensão agir em `chrome://`, `edge://` e nas lojas de extensões.
- **Vídeo incorporado de outro site.** Um player do site B dentro de uma página do site A pode não ser alcançado. Abra o vídeo no site dele.
- **Volume extra.** Só funciona quando o site permite ler o áudio. Nos outros, o controle fica desligado e explica o motivo.
- **Transmissão ao vivo.** A detecção é uma estimativa e erra nos dois sentidos.
- **Sites que insistem na própria velocidade.** A extensão reaplica a sua algumas vezes e depois desiste, para não travar o player.
- **Bloqueio.** É básico e não substitui um bloqueador completo.
- **Restaurar sessão.** Só endereços `http` e `https` são reabertos. O que você digitou em formulários não volta.

## Desenvolvimento

JavaScript puro, sem instalação de pacotes nem etapa de compilação. Os testes pedem Node 22.4 ou mais novo.

```sh
node tests/specs-node.mjs                   # testes de unidade
node tests/e2e-cdp.mjs                      # Chrome e Edge de verdade, ao mesmo tempo
node tests/e2e-cdp.mjs --browser=chrome     # só um deles
node tools/package.mjs                      # gera dist/tab-harbor-<versão>.zip
node tools/screenshots.mjs                  # refaz as imagens de docs/
```

Os testes no navegador usam um perfil temporário e páginas locais: não tocam no seu perfil nem na internet. Se o navegador estiver fora do lugar padrão, defina `CHROME_PATH` ou `EDGE_PATH`.

| Pasta | Conteúdo |
|---|---|
| `ui/`, `styles/` | telas do popup e do painel lateral |
| `lib/` | regras e serviços, sem tela |
| `content/` | controle do vídeo dentro da página |
| `rules/` | lista do bloqueio |

## Licença

[MIT](LICENSE)
