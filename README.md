# Tab Harbor

Extensão Chrome (Manifest V3) para gerenciar abas, controlar a velocidade de vídeos HTML5 e bloquear domínios de anúncios dentro do navegador. JavaScript puro, sem dependências, sem rede e sem telemetria.

## Instalação

1. Abra `chrome://extensions`.
2. Ative **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e escolha esta pasta.

## Ferramentas

**Abas** — lista das abas da janela atual agrupadas por domínio, com busca por título/URL e atalhos de teclado (setas navegam, Enter ativa, Esc limpa a busca). Abas fixadas e a aba ativa nunca entram em ações de fechamento. O aviso de duplicadas considera rotas SPA distintas (`#/inbox` ≠ `#/sent`) como páginas diferentes.

**Sessões** — até 20 sessões salvas, com nome, restauração e exclusão. A restauração é parcial e honesta: só abre URLs `http`/`https` válidas e informa quantas foram ignoradas.

**Velocidade do vídeo** — stepper, predefinições (1x a 3x) e as opções *lembrar neste site* e *voltar a 1x*. Opcionalmente, o modo persistente mantém a taxa aplicada enquanto a página estiver aberta.

**Bloqueio básico** — regras `declarativeNetRequest` contra domínios de anúncios e rastreadores, com lista de bloqueio, lista de permissão (que tem prioridade) e sites pausados.

## Permissões

| Permissão | Por quê |
|---|---|
| `tabs`, `storage` | listar abas e salvar preferências |
| `scripting`, `activeTab` | injetar os controles de vídeo após um clique |
| `declarativeNetRequest` | bloquear domínios na lista |
| `sidePanel` | painel lateral |
| `http(s)://*/*` (opcional) | somente para o modo persistente de vídeo |

O acesso amplo às páginas **só é pedido** quando você ativa o modo persistente em Configurações. Sem ele, a extensão funciona apenas com o popup e o painel lateral após um clique.

## Limites

- O bloqueio é **básico e deliberadamente conservador**: cobre a lista incluída e seus domínios extras; não substitui um bloqueador de anúncios completo nem altera o DNS do Windows.
- A detecção de transmissão ao vivo é **heurística** (duração, janela `seekable`, texto da página) e pode errar nos dois sentidos. A política padrão é *sugerir* antes de mudar a velocidade.
- Sites com players que reescrevem a velocidade são combatidos com reaplicação limitada em frequência; em casos extremos a reaplicação é pausada para não entrar em laço com o player.
- Páginas internas do Chrome (`chrome://`, `chrome-extension://`) não aceitam injeção.

## Dados

Tudo fica no armazenamento local do navegador:

- `tabHarborSettings` — preferências (schema v2).
- `tabHarborSessions` — sessões salvas (formato estável).

Não há servidor, login, sincronização ou coleta de dados. Exportar/importar configurações usa um arquivo JSON gerado por você.

## Desenvolvimento

```
node tests/specs-node.mjs   # suíte de unidade (sem rede, sem Chrome)
node tests/e2e-cdp.mjs      # ponta a ponta em Chrome isolado via CDP
```

A suíte E2E sobe um Chrome headless com perfil temporário, carrega a extensão e verifica configurações padrão, regras DNR, registro do script persistente, aplicação de velocidade (inclusive contra um player que tenta desfazer a taxa e troca o elemento de vídeo) e reinício. Os vídeos da página de teste são mídia local — nenhuma verificação depende de internet.

`tests/index.html` roda a mesma suíte de unidade no navegador.
