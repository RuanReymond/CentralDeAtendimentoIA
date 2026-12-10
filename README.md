# Central de Atendimento com IA

Sistema de atendimento em que o cliente descreve um problema num chat, o backend salva o ticket e usa uma IA para:

- identificar o **assunto**;
- classificar a **categoria**;
- definir a **prioridade**;
- sugerir uma **resposta** para revisão humana;
- encaminhar ao **setor responsável**.

Todo atendimento fica registrado. O funcionário pode **aprovar**, **editar** ou **descartar** a resposta sugerida; `respostaFinal`, quando existe, é mantida separada da sugestão original `respostaSugerida`. **Nenhuma resposta gerada pela IA é enviada automaticamente ao cliente por canal externo.** O único retorno sem revisão humana é uma mensagem fixa do sistema quando a IA informa `entendeu=false`, pedindo que o cliente explique melhor.

O foco não é só chamar uma IA, e sim tratar validação, respostas inválidas, indisponibilidade, retentativas, fila, circuit breaker, revisão humana e rastreabilidade.

## Fluxo

```mermaid
flowchart LR
  C[Cliente no chat] -->|mensagem em aba| S[Sessão]
  S -->|POST /tickets| B[Backend]
  B -->|salva como recebido| D[(PostgreSQL)]
  B --> CB{Circuit breaker}
  CB -->|fechado| IA[IA]
  CB -->|aberto| Q[Fila: aguardando_ia]
  IA -->|sem resposta: espera crescente e nova tentativa| IA
  IA -->|continua sem resposta| Q
  Q -->|a IA voltou| CB
  IA --> L[Limpeza + validação Zod]
  L -->|entendeu=false| N[pedido padrão: não protocola]
  L -->|válida| R[aguardando_revisao + respostaSugerida]
  L -->|inválida persistente| M[classificacao_manual + erro + resposta bruta]
  N --> D
  R --> D
  M --> D
  Q --> D
  D --> P[Painel]
  D --> K[Setores Kanban]
  P --> F[Funcionário revisa]
  K --> F
  F -->|Aprovar| A[respostaFinal = respostaSugerida; respondido]
  F -->|Editar + salvar| E[respostaFinal = texto editado; respondido]
  F -->|Descartar| X[respostaFinal = null; classificacao_manual]
  F -->|Categoria + salvar| CAT[Categoria/setor atualizado]
  A --> D
  E --> D
  X --> D
  CAT --> D
```

### Fluxo em palavras

1. Cliente abre uma aba e envia mensagem; nova aba `+`; `X` encerra somente a sessão local.
2. Backend valida entrada e salva como `recebido` **antes** de chamar a IA.
3. IA recebe contrato, regras e exemplos validados; `GeminiProvider` pede JSON estruturado; `MockProvider` permite testes.
4. Backend limpa markdown/texto em volta quando possível, normaliza valores seguros, valida com Zod e reenvia erro à IA em até 2 retentativas.
5. **`entendeu=false` na verificação inicial**: a IA informa que não identificou problema; **nada é salvo e nenhum protocolo é gerado**; o cliente recebe o pedido padrão para descrever o problema de novo e continua na mesma aba. Se a verificação inicial não pôde ser feita (IA indisponível/resposta inválida) e o ticket já existe, ele pode ficar `aguardando_cliente` com `respostaFinal` padrão; nesse caso o cliente recebe o pedido e o ticket original permanece registrado.
6. **`entendeu=true`**: `aguardando_revisao`, `categoria`, `prioridade`, `assunto`, `respostaSugerida`.
7. **Resposta inválida persistente**: `classificacao_manual`, `erroIa`, `respostaBrutaIa`, sem inventar classificação/resposta.
8. **IA indisponível**: `aguardando_ia`; `proximaTentativaEm`; backoff; breaker; fila; recuperação `recebido`; eventual `classificacao_manual`.
9. Ticket aparece no **Painel** e no **Setores**. Categoria pode ser alterada por humano; setor segue `departamentos.codigo`.
10. Revisão `Aprovar` / `Editar` / `Descartar`, sempre `POST /tickets/:id/revisao`, `id` correto, `respostaSugerida` original preservada.
11. **Aprovar** `respostaFinal=respostaSugerida`; **Editar** `respostaFinal` com texto revisado; `sugestaoAlterada`; `revisaoAcao`; `revisadoEm`; `respondido`.
12. **Descartar** `respostaFinal=null`; `revisaoAcao=descartado`; `classificacao_manual`; não cancela ticket; original preservada.
13. **Abrir atendimento** `index.html?ticket=ID`; `ticketId` por aba; respostas `respostaFinal` só vão ao ticket correspondente.

## Páginas

- `frontend/index.html` — chat, múltiplas sessões, `+`, `X`, persistência local, `ticketId`, mensagens `cliente/sistema/atendente`, navegação Chat/Painel/Setores.
- `frontend/painel.html` — **Painel**, **Revisão**, **Revisado pela IA**, categoria, prioridade, filtros, resposta sugerida/final, falha, resposta bruta, status `aguardando_cliente`, `aguardando_ia`, `aguardando_revisao`, `classificacao_manual`, `respondido`, `recebido`.
- `frontend/setores.html` — **Setores**, Kanban **6 setores**, **3 por linha**, cards `.kanban-card`, `.linha-toggle`, `.detalhe-grade`, `.review-actions`, `.kanban-abrir`.
- Cards `Setores`: colapsado só **protocolo + assunto**; assunto clicável; expandido `Mensagem do cliente`, `Resposta sugerida`, `Resposta final`, revisão; **Aprovar**, **Editar**, **Descartar**, **Abrir atendimento**.

### Setores

```text
1. Financeiro       → financeiro
2. Suporte Técnico  → suporte_tecnico
3. Comercial        → comercial
4. Logística        → entrega
5. Triagem geral    → outros
6. Sem categoria    → sem_categoria (recebido / aguardando / manual / aguardando_cliente / invalidos)
```

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Frontend | HTML, CSS, JavaScript puro; Live Server |
| Backend | Node.js 20+, TypeScript, Express 5 |
| Validação | Zod; contrato JSON; validação de entrada/output |
| Banco | PostgreSQL; Docker Compose; Neon/PostgreSQL externo; migrations; memória opcional |
| IA | `AiProvider`; `MockProvider`; `GeminiProvider`; `@google/genai`; `IA_PROVIDER=mock|gemini` |
| Gemini | `GEMINI_API_KEY`; `GEMINI_MODEL`; saída estruturada; temperatura 0; 50 exemplos few-shot `EXEMPLOS_TREINAMENTO` |
| Falhas | timeout; `AbortController`; retry; backoff; circuit breaker; `aguardando_ia`; `aguardando_cliente`; `classificacao_manual`; `recebido` recovery |
| Revisão | `respostaSugerida`, `respostaFinal`, `revisaoAcao`, `revisadoEm`, `sugestaoAlterada`, `POST /tickets/:id/revisao`, `POST /tickets/:id/categoria`, `GET /revisao/metricas` |
| Testes/build | Vitest; Supertest; testes PostgreSQL temporários; `npm test`; `npm run typecheck`; `npm run build`; `tsc`; `tsx` |

**Gemini real gratuito:** modelo sugerido `gemini-3.5-flash-lite`, somente se disponível na conta com cota gratuita. Verificar Google AI Studio, quota, disponibilidade, termos e uso de dados. **Não é fine-tuning**; é prompt + few-shot + JSON schema + validação. Os 50 exemplos têm `mensagem`, `assunto`, `categoria`, `prioridade`, mas não `respostaSugerida`. Não há fallback silencioso para `mock`. 429/503 podem ocorrer.

## Estrutura do repositório

```text
Central de Atendimento IA/
├── frontend/
│   ├── index.html                 chat + sessões + abas + X + + + navegação
│   ├── painel.html                Painel + Revisão + Revisado pela IA + filtros
│   ├── setores.html               Kanban 6 setores
│   ├── css/style.css
│   └── js/
│       ├── api.js                 chamadas API
│       ├── dados.js               categorias, setores, status, prioridades, exemplos
│       ├── chat.js                sessões, persistência, resposta por ticket id
│       ├── painel.js              revisão, categoria, renderização, filtros, polling
│       └── setores.js             Kanban, expandir, aprovar/editar/descartar, abrir atendimento
├── backend/
│   ├── src/ai/
│   │   ├── ai.provider.ts
│   │   ├── ai.schema.ts           `entendeu`, categoria, prioridade, assunto, respostaSugerida
│   │   ├── mock.provider.ts       modos + `nao_entendi` + `[falha:...]`
│   │   ├── nao-entendi.ts         `MENSAGEM_NAO_ENTENDI`, `classificacaoNaoEntendida`
│   │   ├── gemini.provider.ts     prompt + contrato + erros
│   │   ├── exemplos-treinamento.ts
│   │   ├── provider.factory.ts
│   │   ├── validar-resposta.ts
│   │   ├── classificador.ts
│   │   ├── classificar-ticket.ts  `pedirEsclarecimento`, `aplicarClassificacao`, fila, manual
│   │   ├── circuit-breaker.ts
│   │   ├── fila-classificacao.ts
│   │   └── servico-ia.ts
│   ├── src/revisao/               aprovar/editar/descartar + métrica + categoria routes
│   ├── src/tickets/               tipos, schema, rotas, repositório, `aguardando_cliente`
│   ├── src/db/
│   │   ├── migrations/
│   │   │   ├── 001_inicial.sql
│   │   │   ├── 002_resposta_bruta_ia.sql
│   │   │   ├── 003_fila_ia.sql
│   │   │   ├── 004_revisao_humana.sql
│   │   │   └── 005_aguardando_cliente.sql
│   │   ├── pg-ticket.repository.ts
│   │   ├── migrar.ts
│   │   └── pool.ts
│   ├── src/middlewares/error-handler.ts
│   ├── src/app.ts
│   ├── src/config.ts
│   ├── src/server.ts
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   └── .env.example
├── docker-compose.yml
├── .gitignore
└── README.md
```

Migration `005_aguardando_cliente.sql` atualiza checks de `tickets.status`, incluindo `aguardando_cliente`, preservando `recebido`, `aguardando_ia`, `aguardando_revisao`, `classificacao_manual`, `respondido`.

## Como rodar o projeto

### Requisitos

- **Node.js 20+**; verificado com Node.js 24.
- npm.
- PostgreSQL, Docker, Neon/PostgreSQL gratuito; ou `DATABASE_URL` vazia para memória.
- VS Code + Live Server; frontend porta **5500**.
- `IA_PROVIDER=mock`, sem key, ou `IA_PROVIDER=gemini` + `GEMINI_API_KEY` + `GEMINI_MODEL`.
- Dados reais só com autorização e conformidade; testes usam dados fictícios.

### Banco local com Docker

Na raiz:

```bash
docker compose up -d
```

Banco local: `atendimento`, usuário `atendimento`, senha local `atendimento`, porta `5432`. **Somente desenvolvimento**; produção exige credenciais próprias. Pode usar Neon copiando `DATABASE_URL`, sem versionar.

### Backend

```bash
cd backend
npm install
cp .env.example .env
# Linux/macOS; editar DATABASE_URL / CORS_ORIGIN / IA_PROVIDER
npm run db:migrate
npm run dev
```

PowerShell:

```powershell
cd backend
npm install
Copy-Item .env.example .env       # não sobrescrever .env existente
npm run db:migrate
npm run dev
```

Se Docker, `docker compose up -d` **antes** `cd backend`. Se Neon, não iniciar Docker; informar `DATABASE_URL`. Se `DATABASE_URL` vazio, usar memória. API `http://localhost:3000`; `GET /health`. Sem `DATABASE_URL`, não rodar `db:migrate`.

### Frontend

Abrir `frontend/` no VS Code; `index.html` Live Server **5500**.

```text
Chat    http://localhost:5500/index.html
Painel  http://localhost:5500/painel.html
Setores http://localhost:5500/setores.html
```

Ajustar `CORS_ORIGIN=http://localhost:5500,http://127.0.0.1:5500` ou porta real. Não editar `.env` com segredos no Git.

### Provedor simulado

```dotenv
IA_PROVIDER=mock
IA_MOCK_MODO=normal
IA_MOCK_LATENCIA_MS=300
```

Reiniciar backend. `IA_MOCK_MODO`: `normal`, `json_quebrado`, `campo_faltando`, `categoria_inventada`, `prioridade_invalida`, `valores_formatados`, `resposta_vazia`, `markdown`, `texto_extra`, `timeout`, `indisponivel`, `instavel`, `nao_entendi`. `[falha:...]` por mensagem. Sem key Gemini.

### Gemini

```dotenv
IA_PROVIDER=gemini
GEMINI_API_KEY=...     # somente backend/.env local; nunca Git/frontend/chat
GEMINI_MODEL=gemini-3.5-flash-lite
```

Reiniciar. Modelo deve existir e ter quota; `gemini-3.5-flash-lite` recomendado só se disponível. `IA_TIMEOUT_MS`, retries, breaker, fila são compartilhados pelos provedores.

### Testes / typecheck / build / produção

```bash
cd backend
npm test
npm run typecheck
npm run build
```

Suíte cobre contrato, `entendeu`, `nao_entendi`, `aguardando_cliente`, resposta inválida, retry, timeout, backoff, breaker, fila, PostgreSQL, revisão, `respostaFinal`, categoria. PostgreSQL só com `DATABASE_URL`; schemas temporários; não mexe dados reais. **Status de verificação:** não afirmar suíte verde sem rodar; nesta verificação houve **201 testes passados**, mas `classificador.test.ts` não carregou por imports inválidos pré-existentes `./ticket.repository` / `./ticket.types`, em vez de `../tickets/...`.

Produção:

```bash
npm run db:migrate
npm run build
npm start
```

- `DATABASE_URL`, `PORT`, `CORS_ORIGIN`, `IA_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, limites no secret store.
- Frontend estático + backend + PostgreSQL persistente.
- Frontend `Live Server` só desenvolvimento.
- Build CommonJS `dist`; `npm start`.

## Exemplo de `.env`

Criar `backend/.env`, **não** na raiz, **não** versionar; `.env.example` sem segredos.

```dotenv
# Servidor
PORT=3000
CORS_ORIGIN=http://localhost:5500,http://127.0.0.1:5500

# Banco
# Docker local; vazio = memória; Neon/PostgreSQL externo com DATABASE_URL própria.
DATABASE_URL=postgresql://atendimento:atendimento@localhost:5432/atendimento

# IA: "mock" ou "gemini"
IA_PROVIDER=mock
# IA_PROVIDER=gemini

# Gemini somente no .env local
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite

# Tempo por chamada e resposta inválida
IA_TIMEOUT_MS=8000
IA_MAX_RETENTATIVAS=2

# Mock
IA_MOCK_MODO=normal
IA_MOCK_LATENCIA_MS=300

# IA sem resposta
IA_RETENTATIVAS_REDE=2
IA_ESPERA_BASE_MS=500

# Circuit breaker
IA_CB_LIMITE_FALHAS=5
IA_CB_ESPERA_MS=30000

# Fila aguardando_ia
IA_FILA_INTERVALO_MS=2000
IA_FILA_ESPERA_BASE_MS=5000
IA_FILA_ESPERA_MAX_MS=60000
IA_FILA_MAX_TENTATIVAS=8
IA_FILA_IDADE_MAX_MS=600000

# recuperar recebido
IA_RECUPERAR_APOS_MS=60000
```

`.gitignore`: `.env`, `.env.*`, `node_modules`, `dist`, `coverage`, `*.log`, `*.db`, `*.sqlite`, `.DS_Store`, `Thumbs.db`, `.vscode/`, `*.log`; `.env.example` permitido. `.env` contém `GEMINI_API_KEY`, `DATABASE_URL`, `CORS_ORIGIN`, `IA_PROVIDER`, `GEMINI_MODEL`, etc. Nunca colar chave em `.env.example`, `README`, commits, logs, frontend, screenshots, chat ou respostas. Se chave vazou, revogar/regenerar.

## Contrato de dados

### Contrato obrigatório da IA

A IA deve devolver somente JSON válido, sem comentários, sem markdown, sem texto em volta. `GeminiProvider` pede JSON; backend consegue recuperar alguma sujeira quando possível, mas valida depois. Campos extras são removidos; campos obrigatórios não podem faltar. `entendeu` `false` informa incapacidade; `true` informa problema identificável; se `entendeu` faltar no Zod vale `true` por compatibilidade, mas `GeminiProvider` o solicita. Se `entendeu=false`, backend ignora campos restantes e usa `MENSAGEM_NAO_ENTENDI`; outros valores ainda precisam satisfazer schema.

```json
{
  "entendeu": true,
  "categoria": "financeiro",
  "prioridade": "alta",
  "assunto": "Cobrança duplicada no cartão",
  "respostaSugerida": "Olá! Recebemos sua solicitação. Vamos verificar a cobrança e retornar com o resultado."
}
```

Exemplo `entendeu=false`:

```json
{
  "entendeu": false,
  "categoria": "outros",
  "prioridade": "baixa",
  "assunto": "Mensagem não compreendida",
  "respostaSugerida": "Qualquer resposta aqui é ignorada"
}
```

| Campo | Regra |
|---|---|
| `entendeu` | booleano; `true` problema identificável; `false` ininteligível/cumprimento/vago; default `true` no Zod; `Gemini` solicita o campo |
| `categoria` | `financeiro`, `suporte_tecnico`, `comercial`, `entrega`, `outros`; `outros` quando `entendeu=false` |
| `prioridade` | `urgente`, `alta`, `media`, `baixa`; `baixa` quando `entendeu=false` |
| `assunto` | obrigatório; 3–120; `Mensagem não compreendida` quando `entendeu=false` |
| `respostaSugerida` | obrigatório; 1–1500; quando `entendeu=false`, backend usa `MENSAGEM_NAO_ENTENDI`, ignorando texto da IA |
| `respostaSugerida` | profissional; não inventar protocolo, prazo, reembolso, valor, status, solução, pedido, política ou ação; revisão humana |

Categorias/setores:

```text
financeiro      → Financeiro
suporte_tecnico → Suporte Técnico
comercial       → Comercial
entrega         → Logística
outros          → Triagem geral
sem_categoria   → Sem categoria (só painel Kanban, não categoria da IA)
```

### Campos do ticket

```text
id
mensagem                 1–2000
categoria                null ou categoria permitida
prioridade               null ou prioridade permitida
assunto                  null ou texto
respostaSugerida         sugestão original da IA; null se indisponível / aguardando_cliente
respostaFinal            resposta aprovada/editada; aguardando_cliente usa pedido padrão; null se ausente/descartada
revisaoAcao              null / aprovado / editado / descartado
revisadoEm
sugestaoAlterada         boolean
status                   recebido / aguardando_ia / aguardando_revisao / classificacao_manual / aguardando_cliente / respondido
criadoEm
erroIa
respostaBrutaIa          resposta bruta quando relevante; limitada; removido \u0000
tentativasIa
tentativasFila
proximaTentativaEm
```

### Revisão humana API

```http
POST /tickets/:id/revisao
POST /tickets/:id/categoria
GET /revisao/metricas
```

```json
{ "acao": "aprovar" }
```

```json
{ "acao": "editar", "respostaFinal": "Resposta revisada pelo funcionário" }
```

```json
{ "acao": "descartar" }
```

```json
{ "categoria": "entrega" }
```

Categoria aceita somente valores permitidos. Revisão só `aguardando_revisao` + `respostaSugerida`. `aguardando_cliente` exige novo ticket do cliente, não `Aprovar`. `Aprovar` / `Editar` `respondido`; `Descartar` `classificacao_manual`. `respostaFinal` max 1500.

Métrica backend, não exibida no painel: sugestões revisadas/alteradas/aprovadas sem alteração/editadas/editadas com mudança/descartadas + percentuais. `sugestaoAlterada=true` = editada com mudança + descartada; editar sem mudança não conta; categoria sozinha não conta. `revisaoAcao` não prova qualidade factual.

Endpoints `POST /tickets`, `GET /tickets`, `GET /tickets/:id`, `POST /tickets/:id/categoria`, `POST /tickets/:id/revisao`, `GET /revisao/metricas`, `GET /ia/status`, `POST /ia/simulacao/queda` (mock), `DELETE /ia/simulacao/queda` (mock), `GET /health`.

## Como demonstrar as falhas

Com `IA_PROVIDER=mock`, provocar no chat com mensagens fictícias. `[falha:nome]`, `[falha:nome:N]`; `[falha:nome:N]` erra N primeiras chamadas. `[falha:nome:1]`, `[falha:nome:2]`, `[falha:categoria_inventada:2]`, `[falha:json_quebrado:1]`, `[falha:campo_faltando:1]`, `[falha:prioridade_invalida:1]`, `[falha:resposta_vazia:1]`. O marcador é removido do assunto no mock; exemplos devem ser dados fictícios.

### Casos normais e `entendeu=false`

| Mensagem no chat | O que acontece |
|---|---|
| `Meu pedido atrasou` | `entrega`; `aguardando_revisao`; `respostaSugerida`; `Aprovar`, `Editar`, `Descartar`, categoria |
| `Meu pedido atrasou [falha:markdown]` | JSON markdown; limpeza; sem nova chamada |
| `Meu pedido atrasou [falha:texto_extra]` | texto em volta; extração; sem nova chamada |
| `Meu pedido atrasou [falha:valores_formatados]` | capitalização/acentos/espaços; normalização; sem nova chamada |
| `asdfgh`, `oi`, `bom dia`, `Preciso de ajuda`, `deu problema`, `ajuda` | `entendeu=false`; pedido padrão; **sem ticket e sem protocolo** |
| `Meu pedido atrasou [falha:nao_entendi]` | força `entendeu=false`, mesmo claro; **sem ticket e sem protocolo** |
| `Meu pedido atrasou [falha:json_quebrado:1]` | erra 1; retry com resposta anterior + erro; sucesso na 2ª se permitido |

`entendeu=false` não é `classificacao_manual` e não abre circuit breaker. Na verificação inicial **não cria ticket**, não define `respostaSugerida`, não gera protocolo e não entra em revisão. Se o ticket já existia (verificação inicial indisponível), ele pode ficar `aguardando_cliente` com `respostaFinal=MENSAGEM_NAO_ENTENDI`.

### Resposta da IA inválida

| Situação | Comportamento |
|---|---|
| JSON quebrado | `json_invalido`; até 2 retry; `classificacao_manual`; resposta bruta |
| Campo faltando `entendeu`, `categoria`, `prioridade`, `assunto`, `respostaSugerida` | `contrato_invalido`; campo no erro; retry; manual |
| Categoria inventada | retry com lista; manual |
| Prioridade inventada | retry; manual |
| Assunto curto/longo | retry; manual |
| `respostaSugerida` vazia/longa | retry; manual |
| Campo tipo errado | retry; manual |
| `entendeu` tipo errado | retry; manual; `entendeu=false` precisa ser booleano real |
| Valores sujos recuperáveis | markdown, texto em volta, BOM, espaços, capitalização/acentos em `categoria`,`prioridade`, JSON balanceado | limpa; `recuperada`; sem nova chamada se Zod passa |
| `Financeira`, `Crítica`, `rh`, `Financeiro` no output da IA | inválidos; `Financeira` só normalizado no dataset externo, não output |
| JSON válido mas conteúdo semanticamente duvidoso | contrato não prova verdade; revisão humana pode editar/descartar |

Retry `correcao.respostaAnterior`, `correcao.erro`, contrato; total 3 chamadas padrão. Conteúdo inválido prova provedor respondeu; **não abre circuit breaker**. Conteúdo vazio `""` vira resposta inválida; erro de comunicação vira `provedor_indisponivel`. Retry `json_invalido`, `contrato_invalido` não contam `429`,`503`,timeout.

### API indisponível

Marcadores `[falha:timeout]`, `[falha:indisponivel]`, `[falha:instavel]`; painel `Simular queda da IA`, `Restaurar IA`, só `MockProvider`. Botões `Simular queda da IA (30s)`. `POST /ia/simulacao/queda`, `DELETE`; `tipo=indisponivel|timeout`; `segundos`. `Gemini` retorna `ErroProvedor`; `status` 429/503; chave ausente/inválida; `GeminiModel` ausente; sem key; sem mock fallback.

- `timeout`, rede, 429/quota, 503, erro 5xx, `provedor_indisponivel`, `circuito_aberto`.
- `IA_TIMEOUT_MS`.
- `IA_RETENTATIVAS_REDE`, backoff `500,1000,2000...`, teto, jitter.
- Circuit breaker `FECHADO`, `ABERTO`, `MEIO ABERTO`, `IA_CB_LIMITE_FALHAS`, `IA_CB_ESPERA_MS`, teste, reopen, close, fila.
- Fila `IA_FILA_INTERVALO_MS`, `IA_FILA_ESPERA_BASE_MS`, `IA_FILA_ESPERA_MAX_MS`, `IA_FILA_MAX_TENTATIVAS`, `IA_FILA_IDADE_MAX_MS`.
- `IA_RECUPERAR_APOS_MS`, `recebido`.
- Sem `Retry-After` específico Gemini; não inventar resposta; preservar original; eventual `classificacao_manual`.

**Simulação circuit breaker + fila:** `Simular queda`, escrever mensagens; `aguardando_ia`; `circuito.estado=aberto`; `fila.aguardando`; `Restaurar IA`; `GET /ia/status`; fila processa tickets.

### Falhas e comportamento do sistema

| Situação | Comportamento | Situação atual |
|---|---|---|
| Mensagem vazia / >2000 / só espaços / tipo errado | `400 dados_invalidos`, lista campos | implementado |
| JSON quebrado na requisição HTTP | `400 json_invalido` | implementado |
| Banco fora do ar | `503 banco_indisponivel`, sem detalhes internos | implementado |
| Banco falhou antes/depois da IA | `recebido` pode recuperar; não perder mensagem se persistência permitir | implementado |
| `entendeu=false` | verificação antes de protocolar: pedido padrão, **sem ticket e sem protocolo**; se o ticket já existia, `aguardando_cliente` | implementado |
| Resposta da IA formato sujo | limpeza + normalização segura | implementado |
| Resposta da IA inválida | retry + `classificacao_manual` + `respostaBrutaIa` + `erroIa` | implementado |
| IA timeout / fora | retry + backoff + `aguardando_ia` | implementado |
| 429 / 503 / erro 5xx | `provedor_indisponivel` + backoff + breaker + fila | implementado |
| Chave/modelo Gemini | erro claro; `provedor_indisponivel`; não vazar key; corrigir `.env`; não mock | implementado |
| Conteúdo inválido | não abre breaker; retry independente de retry rede | implementado |
| Circuit breaker aberto | não chama IA; `aguardando_ia`; teste quando reabre | implementado |
| Fila persistente | PostgreSQL; memória não sobrevive restart | implementado |
| Servidor caiu | `recebido` recupera após `IA_RECUPERAR_APOS_MS`; `aguardando_ia` PostgreSQL permanece | implementado |
| Fila esgota | `classificacao_manual`; original preservado; humano assume | implementado |
| `Aprovar` | `respostaFinal=respostaSugerida`; `aprovado`; `sugestaoAlterada=false`; `respondido`; id correto | implementado |
| `Editar` | `respostaFinal` editado; `editado`; `sugestaoAlterada` real; `respondido`; original preservada | implementado |
| `Editar` sem mudança | `editado`; `sugestaoAlterada=false`; `respostaFinal=respostaSugerida` | implementado |
| `Descartar` | `descartado`; `sugestaoAlterada=true`; `respostaFinal=null`; `classificacao_manual`; `erroIa=sugestao_descartada`; original preservada | implementado |
| Categoria humana | `POST /tickets/:id/categoria`; remap setor; `outros`; no wipe response/review | implementado |
| `Revisão` | sem categoria + `outros` + sem resposta; exclui `aguardando_cliente`; filtros | implementado |
| `Revisado pela IA` | lista geral; filtro prioridade; expandível | implementado |
| `Setores` | 6; 3/linha; só protocolo+assunto; details; review; open; `Sem categoria` | implementado |
| Multi-sessão | abas, `+`, `X`, `ticketId`, rascunho/mensagens, persistência local, `ticket` query, `respostaFinal` id correto | implementado |
| `X` | fecha aba local; não apaga backend | implementado |

## Limitações conhecidas

- **Uma instância.** `emProcessamento`, breaker, sessões locais, fila processing; multi-instância exige locks PostgreSQL/`SKIP LOCKED`, fila distribuída, breaker compartilhado.
- Sem `DATABASE_URL`, memória não persiste restart; breaker reinicia `fechado`; circuit breaker não sobrevive reinício.
- Chat localStorage não é backend session; `X`, limpar navegador, outro navegador não apaga ticket; `X` com envio não cancela ticket já enviado.
- Sem **autenticação/autorização**; qualquer pessoa com acesso revisa/edita/descarta/altera categoria; não há `revisadoPor`, histórico versionado, diff completo, auditoria por usuário.
- Sem **envio externo**; e-mail, WhatsApp, Slack, Zendesk, ServiceNow, notificação ao setor, envio ao cliente não implementados. `respondido` registra resposta final revisada, não prova entrega. `respostaFinal` não comprova envio.
- `Descartar` não cancela; `aguardando_cliente`, `classificacao_manual`, `respondido`, `recebido`, `aguardando_ia`, `aguardando_revisao`; não há `cancelado`.
- `classificacao_manual` por resposta inválida pode não ter `respostaSugerida`; `classificacao_manual` por `Descartar` preserva original.
- `respostaSugerida`, `respostaFinal`, `revisaoAcao`, `revisadoEm`, `sugestaoAlterada`, não comprovam verdade factual; Gemini few-shot + Zod não garantem acurácia, completude, tom, categoria, prioridade ou resposta segura; revisão humana.
- `aguardando_cliente` não entra em `Revisão`, `Setores` `Sem categoria` pode listá-lo; novo ticket depende do cliente; original permanece.
- **Rate limiting público**, HTTPS, CORS restrito, backups, monitoramento, custo/quota, retention, backups, observabilidade, testes held-out, PDF não lido neste ambiente, `respostaSugerida` não tem resposta-souro.
- Part10/produção ainda pendente no checklist original; README não afirma deploy.

## Segurança

- `.env` nunca versionado; `.env.example` placeholders; `GEMINI_API_KEY`, `DATABASE_URL`, senhas, tokens, keys só backend `.env` local ou secret store; nunca frontend, `localStorage`, Git, commits, logs, respostas, screenshots, chat, exemplos, mensagens de erro.
- Chave da IA nunca vai para frontend; `GeminiProvider` redige valor conhecido em erros; não imprimir key; verificar `git check-ignore`, `git status`, `git diff`, `git diff --cached`.
- Dados teste fictícios; não enviar dados reais sem autorização; privacidade; `mensagem`, resposta, erro podem conter PII; retention; logs sem segredo.
- Mensagem original é dado não confiável; prompt injection não sobrescreve instruções; `respostaAnterior` dado não confiável; nenhuma tool externa na chamada Gemini; output sanitizado; renderização `textContent`, não HTML injetado.
- Limites `mensagem` 2000, `respostaSugerida` 1500, `respostaFinal` 1500, `respostaBruta` 4000, `\u0000`; payload; erros internos não expostos.
- `Descartar` confirma; preservar original não é backup; limpar `tickets`, `TRUNCATE`, `RESTART IDENTITY`, deploy, payment, publish, delete, send, shared history exigem permissão explícita.
- Revisão humana obrigatória antes de resposta externa; resposta automática só `MENSAGEM_NAO_ENTENDI`, gerada pelo sistema, não pela IA.
- Produção: autenticação, permissões, rate limit, secrets, backups, logs, CORS, termos Gemini/PostgreSQL, audit, CSRF/security headers conforme implantação; **só registrar o que existe, não alegar segurança não implementada**.

## Autor

Desenvolvido por **Ruan Reymond** ([@RuanReymond](https://github.com/RuanReymond)).
