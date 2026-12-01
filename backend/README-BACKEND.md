# Backend — Central de Atendimento com IA

API em Node.js + TypeScript + Express. Na etapa atual (6/10) ela recebe tickets, guarda tudo no PostgreSQL
e classifica cada mensagem com um **provedor de IA simulado**, validando a resposta, pedindo correção quando
ela vem errada e guardando o que a IA respondeu quando não há jeito. O tratamento da API fora do ar
(timeout com retentativas, circuit breaker e fila) é a etapa 7.

## Requisitos
- Node.js 20 ou superior
- Um PostgreSQL: Docker (`docker compose up -d` na raiz) ou um banco gratuito na nuvem (ex.: Neon), com a URL em `DATABASE_URL`

## Como rodar
```bash
cd backend
npm install
cp .env.example .env      # Windows (PowerShell): Copy-Item .env.example .env
npm run db:migrate        # cria/atualiza as tabelas
npm run dev               # http://localhost:3000
```
Sem `DATABASE_URL` no `.env`, o servidor usa armazenamento em memória (os dados somem ao reiniciar).

## Scripts
| Comando | O que faz |
|---|---|
| `npm run dev` | servidor com recarga automática |
| `npm run db:migrate` | aplica as migrações de `src/db/migrations` que ainda faltam |
| `npm test` | roda os testes (os de banco só rodam se houver `DATABASE_URL`) |
| `npm run typecheck` | confere os tipos sem gerar arquivos |
| `npm run build` / `npm start` | compila e roda a versão de produção |

## Endpoints
| Método | Rota | Descrição |
|---|---|---|
| GET | `/health` | verifica se a API está no ar |
| POST | `/tickets` | cria um ticket. Corpo: `{ "mensagem": "texto" }` (1 a 2000 caracteres) |
| GET | `/tickets` | lista os tickets, do mais recente para o mais antigo |
| GET | `/tickets/:id` | busca um ticket |

Erros seguem o formato `{ "erro": "codigo", ... }`: `dados_invalidos` e `json_invalido` (400),
`ticket_nao_encontrado` (404), `banco_indisponivel` (503) e `erro_interno` (500).

Campos do ticket: `id`, `mensagem`, `categoria`, `prioridade`, `assunto`, `respostaSugerida`, `status`, `criadoEm`
e, sobre a IA, `tentativasIa` (quantas chamadas foram feitas), `erroIa` (por que falhou) e
`respostaBrutaIa` (a última resposta recebida, só guardada quando falha).

## Como um ticket é processado
1. `POST /tickets` salva o ticket com status `recebido` e **responde na hora** ao cliente.
2. Em segundo plano, o backend pede à IA a classificação (com tempo limite).
3. **Limpeza:** tira blocos markdown (` ```json `) e textos em volta do JSON.
4. **Normalização:** `"Média"`, `"ALTA"` e `"Suporte Técnico"` viram `media`, `alta` e `suporte_tecnico`.
5. **Validação:** o JSON é conferido com o contrato Zod (`src/ai/ai.schema.ts`).
6. **Resposta inválida:** o sistema pede de novo (até `IA_MAX_RETENTATIVAS` vezes) enviando à IA a resposta
   anterior e o que estava errado.
7. **Deu certo:** o ticket recebe categoria, prioridade, assunto e resposta sugerida e vai para `aguardando_revisao`.
8. **Continuou inválida (ou a IA não respondeu):** o ticket **não se perde**. Vai para `classificacao_manual`,
   com o motivo (`erroIa`), a última resposta bruta (`respostaBrutaIa`) e o número de chamadas (`tentativasIa`).

Com os valores padrão, uma resposta inválida gera no máximo 3 chamadas (a primeira e 2 retentativas).
Timeout e API fora do ar **não** são retentados nesta etapa: vão direto para classificação manual.

## Provedor de IA simulado
O provedor é escolhido por `IA_PROVIDER` (por enquanto só existe `mock`). Ele classifica por palavras-chave e
imita os problemas de uma IA de verdade. O modo vem de `IA_MOCK_MODO` no `.env`:

| Modo | O que simula | Resultado |
|---|---|---|
| `normal` | resposta correta | classificado |
| `markdown` | JSON dentro de um bloco ` ```json ` | **consertado pela limpeza**, classificado |
| `texto_extra` | texto antes do JSON ("Claro! Aqui está...") | **consertado pela limpeza**, classificado |
| `valores_formatados` | `"FINANCEIRO"`, `"Média"` | **consertado pela normalização**, classificado |
| `json_quebrado` | JSON cortado no meio | 3 chamadas, depois `classificacao_manual` |
| `campo_faltando` | falta a `respostaSugerida` | 3 chamadas, depois `classificacao_manual` |
| `categoria_inventada` | categoria fora da lista | 3 chamadas, depois `classificacao_manual` |
| `prioridade_invalida` | prioridade fora da lista (ex.: "Crítica") | 3 chamadas, depois `classificacao_manual` |
| `resposta_vazia` | texto vazio | 3 chamadas, depois `classificacao_manual` |
| `timeout` | IA que não responde | 1 chamada, `classificacao_manual` após `IA_TIMEOUT_MS` (etapa 7 vai tratar) |
| `indisponivel` | erro 503 do provedor | 1 chamada, `classificacao_manual` (etapa 7 vai tratar) |
| `instavel` | falha de forma aleatória em ~30% das chamadas | mistura de resultados |

**Falha sob demanda, pelo chat:** escreva `[falha:nome_do_modo]` em qualquer lugar da mensagem e aquele ticket
usa o modo escolhido. Com um número, a IA erra só nas primeiras chamadas e depois acerta, o que mostra a
retentativa funcionando: `Meu pedido atrasou [falha:json_quebrado:1]` erra uma vez e acerta na segunda chamada.

Variáveis: `IA_TIMEOUT_MS` (padrão 8000), `IA_MAX_RETENTATIVAS` (padrão 2), `IA_MOCK_LATENCIA_MS` (padrão 300).

## Contrato de dados
| Campo | Valores permitidos |
|---|---|
| categoria | `financeiro`, `suporte_tecnico`, `comercial`, `entrega`, `outros` |
| prioridade | `urgente`, `alta`, `media`, `baixa` |
| status | `recebido`, `aguardando_ia`, `aguardando_revisao`, `classificacao_manual`, `respondido` |

O mesmo contrato vale em três lugares: constantes em `tickets/ticket.types.ts`, schema Zod da IA em
`ai/ai.schema.ts` e restrições do banco em `db/migrations/001_inicial.sql`.

## Estrutura
```
src/
├── server.ts                    sobe o servidor (escolhe banco e provedor de IA)
├── app.ts                       monta o Express (usado também nos testes)
├── config.ts                    variáveis de ambiente
├── ai/
│   ├── ai.provider.ts           interface que toda IA implementa
│   ├── ai.schema.ts             contrato Zod do JSON da IA
│   ├── mock.provider.ts         IA simulada, com modos de falha
│   ├── provider.factory.ts      escolhe o provedor pela configuração
│   ├── validar-resposta.ts      limpeza do texto, normalização e validação
│   ├── classificador.ts         chama a IA com tempo limite e faz as retentativas
│   └── classificar-ticket.ts    aplica o resultado (ou a falha) no ticket
├── db/
│   ├── pool.ts, migrar.ts       conexão e migrações
│   ├── migrations/              001_inicial.sql, 002_resposta_bruta_ia.sql
│   └── pg-ticket.repository.ts
├── middlewares/error-handler.ts
└── tickets/                     tipos, schema de entrada, repositório em memória, rotas
```