# Central de Atendimento com IA

Sistema de atendimento em que o cliente descreve um problema no chat, o backend salva o ticket e usa uma IA para:

- identificar o **assunto**;
- classificar a **categoria**;
- definir a **prioridade**;
- sugerir uma **resposta** para revisão humana;
- encaminhar ao **setor responsável**.

Todo atendimento fica registrado e pode ser acompanhado no **Painel** e no quadro **Setores**. O funcionário pode **aprovar**, **editar** ou **descartar** a resposta sugerida; a resposta aprovada/editada fica em `respostaFinal`, separada da sugestão original `respostaSugerida`. **Nenhuma resposta é enviada automaticamente ao cliente por canal externo.** A única resposta que aparece no chat sem revisão humana é o pedido padrão para o cliente descrever o problema de novo, quando a IA não entende a mensagem (texto fixo, não escrito pela IA).

O foco não é só chamar uma IA, mas tratar o que acontece ao redor dela:

- validar resposta antes de confiar;
- tratar JSON quebrado, campo faltando, categoria inventada e outros contratos inválidos;
- separar resposta inválida de API indisponível;
- timeout, retentativas, backoff, circuit breaker e fila;
- preservar tickets e respostas;
- revisão humana;
- auditoria de sugestão original, resposta final e ação de revisão.

## Fluxo

```mermaid
flowchart LR
  C[Cliente no chat] -->|mensagem| S[Sessão/aba]
  S -->|POST /tickets| B[Backend]
  B -->|salva como recebido| D[(PostgreSQL)]
  B --> CB{Circuit breaker}
  CB -->|fechado| IA[IA]
  CB -->|aberto| Q[Fila: aguardando_ia]
  IA -->|sem resposta: espera crescente e nova tentativa| IA
  IA -->|continua sem resposta| Q
  Q -->|a IA voltou| CB
  IA --> L[Limpeza e validação Zod]
  L -->|válida| R[Categoria + prioridade + assunto + respostaSugerida]
  L -->|inválida| RT{Ainda há retentativas?}
  RT -->|sim: resposta anterior + erro| IA
  RT -->|não| M[Classificacao manual + resposta bruta]
  R --> D
  M --> D
  Q --> D
  D --> P[Painel]
  D --> K[Setores: Kanban por setor]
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

Fluxo em palavras:

1. Cliente abre uma aba de atendimento e envia mensagem.
2. Backend valida entrada e salva ticket como `recebido`.
3. Ticket é salvo **antes** de qualquer chamada à IA; mensagem não é perdida se a IA cair.
4. IA recebe contrato, regras e exemplos validados; devolve JSON bruto.
5. Backend remove markdown/texto em volta quando possível, normaliza valores seguros e valida com Zod.
6. Saída válida recebe `aguardando_revisao`, com categoria, prioridade, assunto e `respostaSugerida`.
7. Saída inválida persistente recebe `classificacao_manual`, com motivo e resposta bruta quando houver.
8. IA indisponível deixa ticket em `aguardando_ia`; fila retoma quando serviço volta; há limite e classificação manual.
9. Ticket aparece no **Painel** e na coluna do setor em **Setores**.
10. Funcionário pode trocar categoria e:
   - **Aprovar**: `respostaFinal = respostaSugerida`;
   - **Editar**: `respostaFinal` recebe texto revisado; `respostaSugerida` original permanece;
   - **Descartar**: sugestão é rejeitada; `respostaFinal=null`; original permanece; ticket vai para `classificacao_manual`.
11. **Aprovar** e **Editar** resultam em `respondido`; **Descartar** não cancela o ticket, encaminha para classificação manual.
12. Revisão e resposta final permanecem ligadas ao `ticket.id` correto, inclusive com várias abas de atendimento.
13. **Abrir atendimento**, nos cards de Setores, abre `index.html?ticket=ID`; **X**, nas abas, encerra somente a sessão, sem apagar ticket.

### Páginas

- `frontend/index.html` — chat, sessões em abas, `+`, `X`, persistência local das abas, envio por sessão.
- `frontend/painel.html` — **Painel**, revisão, lista filtrada `Revisão`, lista `Revisado pela IA`, categoria, prioridade, filtros, resposta sugerida/final, `classificacao_manual`, `aguardando_ia`, `aguardando_revisao`, `respondido`, revisão, `respostaBrutaIa`.
- `frontend/setores.html` — **Setores**, Kanban, **3 setores por linha**, uma coluna por setor, cards expansíveis, só assunto colapsado, detalhes expandidos, `Aprovar`, `Editar`, `Descartar`, `Abrir atendimento`.

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Frontend | HTML, CSS, JavaScript puro; Live Server |
| Backend | Node.js 20+, TypeScript, Express 5 |
| Validação | Zod; contrato JSON; validação de entrada; validação de saída |
| Banco | PostgreSQL; Docker Compose; Neon ou PostgreSQL na nuvem; migrações; memória opcional |
| IA | `AiProvider`; `MockProvider`; `GeminiProvider`; `@google/genai`; `IA_PROVIDER=mock|gemini` |
| Gemini | `GEMINI_API_KEY`; `GEMINI_MODEL`; saída estruturada; temperatura 0; resposta JSON; 50 exemplos `few-shot` |
| Fila/circuit breaker | fila `aguardando_ia`; backoff; retentativas; circuit breaker; recuperação de `recebido` |
| Revisão | `respostaSugerida`, `respostaFinal`, `revisaoAcao`, `revisadoEm`, `sugestaoAlterada`; métricas backend `GET /revisao/metricas` |
| Testes | Vitest; Supertest; testes unitários; testes API; testes PostgreSQL em schemas temporários; testes de contrato; testes de cenários de falha |
| Build | `tsc`; `tsx`; `npm run typecheck`; `npm run build`; `npm run dev`; `npm test` |

Provedores:

```text
IA_PROVIDER=mock
IA_PROVIDER=gemini
```

### Gemini gratuito / real

`GeminiProvider` implementa a mesma interface `AiProvider`. Não é fine-tuning; é prompt/few-shot + JSON schema + validação. O arquivo `backend/src/ai/exemplos-treinamento.ts` contém **50 exemplos normalizados** com `mensagem`, `categoria`, `prioridade`, `assunto`. O arquivo original não traz `respostaSugerida`; resposta sugerida é gerada pelo modelo e precisa revisão humana.

Modelo sugerido, **se disponível na conta e com cota gratuita**:

```text
GEMINI_MODEL=gemini-3.5-flash-lite
```

Confirme no Google AI Studio disponibilidade, quota, termos e uso de dados. Respostas **429** e **503** podem ocorrer; não há fallback silencioso para `mock`.

## Estrutura do repositório

```text
Central de Atendimento IA/
├── frontend/
│   ├── index.html                  chat + sessões + abas + X + + + Chat/Painel/Setores
│   ├── painel.html                 painel + revisão + lista geral + filtros
│   ├── setores.html                Kanban por setor
│   ├── css/style.css
│   └── js/
│       ├── api.js                  chamadas ao backend
│       ├── dados.js                categorias, setores, prioridades, status, exemplos
│       ├── chat.js                 sessões, persistência local, ticket + token por aba, resposta do atendente
│       ├── painel.js               painel, revisão, categoria, renderização, filtros, polling
│       └── setores.js              Kanban, revisão, edição, cards expansíveis
├── backend/
│   ├── src/
│   │   ├── ai/
│   │   │   ├── ai.provider.ts      interface AiProvider
│   │   │   ├── ai.schema.ts        schema Zod
│   │   │   ├── mock.provider.ts    provedor simulado + modos de falha
│   │   │   ├── gemini.provider.ts  GeminiProvider + prompt + contrato + erros
│   │   │   ├── exemplos-treinamento.ts
│   │   │   ├── provider.factory.ts seleção mock/gemini
│   │   │   ├── validar-resposta.ts limpeza + normalização + Zod
│   │   │   ├── classificador.ts    retry + timeout + backoff + breaker
│   │   │   ├── classificar-ticket.ts destino respondido/revisão/manual/fila/aguardando cliente
│   │   │   ├── nao-entendi.ts      texto padrão quando a IA não entende a mensagem
│   │   │   ├── circuit-breaker.ts
│   │   │   ├── fila-classificacao.ts
│   │   │   ├── servico-ia.ts
│   │   │   └── ...
│   │   ├── revisao/
│   │   │   ├── revisao.routes.ts   categoria + aprovar/editar/descartar
│   │   │   ├── revisao.schema.ts
│   │   │   ├── revisao.metricas.ts métricas backend
│   │   │   └── revisao.test.ts
│   │   ├── tickets/
│   │   │   ├── ticket.types.ts
│   │   │   ├── ticket.schema.ts
│   │   │   ├── ticket.routes.ts
│   │   │   ├── ticket.repository.ts
│   │   │   ├── token-cliente.ts    token do cliente (gerar, validar, hash)
│   │   │   └── ...
│   │   ├── db/
│   │   │   ├── migrations/
│   │   │   │   ├── 001_inicial.sql
│   │   │   │   ├── 002_resposta_bruta_ia.sql
│   │   │   │   ├── 003_fila_ia.sql
│   │   │   │   ├── 004_revisao_humana.sql
│   │   │   │   ├── 005_aguardando_cliente.sql
│   │   │   │   └── 006_token_cliente.sql
│   │   │   ├── pg-ticket.repository.ts
│   │   │   ├── migrar.ts
│   │   │   └── pool.ts
│   │   ├── middlewares/error-handler.ts
│   │   ├── app.ts
│   │   ├── config.ts
│   │   └── server.ts
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   ├── .env.example
│   └── README.md
├── docker-compose.yml
├── .gitignore
└── README.md
```

## Como rodar o projeto

### Requisitos

- **Node.js 20+**; verificado com Node.js 24.
- **npm**.
- **PostgreSQL**, ou **Docker** local, ou **Neon** / PostgreSQL gratuito; ou usar `DATABASE_URL` vazia para memória.
- **VS Code + Live Server**, ou outro servidor estático; frontend na porta **5500**.
- **Git**.
- Para `IA_PROVIDER=gemini`: `GEMINI_API_KEY`, `GEMINI_MODEL`, modelo disponível e quota; key somente no `.env` local.
- Sem `DATABASE_URL`, backend usa memória; dados não persistem ao reiniciar.

### 1. Clonar / abrir repo

```bash
git clone https://github.com/RuanReymond/CentralDeAtendimentoIA.git
cd CentralDeAtendimentoIA
```

No repo local:

```powershell
cd "C:\Users\reymo\OneDrive\Desktop\workspace\Central de Atendimento IA"
```

### 2. Banco

**Docker local:**

```bash
docker compose up -d
```

**Pular** se usar Neon / PostgreSQL externo ou memória.

Banco local cria `atendimento`, usuário `atendimento`, senha local `atendimento`, porta `5432`. Não usar essas credenciais em produção. Neon: copiar `DATABASE_URL` da conta, sem versionar.

### 3. Backend

```bash
cd backend
npm install
cp .env.example .env        # Linux/macOS
# Windows PowerShell:
# Copy-Item .env.example .env

npm run db:migrate          # se usar PostgreSQL
npm run dev                 # API em http://localhost:3000
```

PowerShell, dentro de `backend/`:

```powershell
Copy-Item .env.example .env
npm install
npm run db:migrate
npm run dev
```

Se `.env` já existe, não sobrescrever; editar `DATABASE_URL`, `CORS_ORIGIN`, `IA_PROVIDER` e, para Gemini, `GEMINI_API_KEY` + `GEMINI_MODEL`.

### 4. Frontend

Abra `frontend/` no VS Code e inicie `index.html` com **Live Server**, porta **5500**.

- Chat: `http://localhost:5500/index.html`
- Painel: `http://localhost:5500/painel.html`
- Setores: `http://localhost:5500/setores.html`

Se `CORS_ORIGIN` não incluir sua origem, ajustar no `.env`:

```text
CORS_ORIGIN=http://localhost:5500,http://127.0.0.1:5500
```

API:

```text
http://localhost:3000
GET /health
```

### 5. Testar com provedor simulado (recomendado primeiro)

```text
IA_PROVIDER=mock
IA_MOCK_MODO=normal
IA_MOCK_LATENCIA_MS=300
DATABASE_URL=...       # opcional
```

Sem chamada Gemini. `MockProvider` pode falhar de propósito. Tickets usam mensagens fictícias nos testes.

### 6. Usar Gemini real

```text
IA_PROVIDER=gemini
GEMINI_API_KEY=...     # somente .env local; nunca chat/Git/frontend
GEMINI_MODEL=gemini-3.5-flash-lite
```

Obter chave no Google AI Studio, escolher modelo disponível e verificar cota gratuita. Reiniciar backend. Usar dados fictícios ou autorizados; verificar termos/privacidade. Voltar `IA_PROVIDER=mock` para testes.

### 7. Testes, typecheck, build

```bash
cd backend
npm test
npm run typecheck
npm run build
```

```bash
npm test && npm run typecheck && npm run build
```

Testes PostgreSQL só rodam se `DATABASE_URL` estiver configurada; usam schema temporário e não mexem nos dados reais. Suíte verificada nesta versão: **193 testes**, **16 arquivos**, typecheck e build.

### 8. Produção

```bash
cd backend
npm run db:migrate
npm run build
npm start
```

- Frontend estático no provedor desejado; backend Node no provedor com PostgreSQL persistente.
- `DATABASE_URL`, `CORS_ORIGIN`, `PORT`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `IA_PROVIDER`, limites no secret store.
- Não publicar `.env`, chave Gemini, `DATABASE_URL` com senha, logs com segredos.
- Avaliar rate limit público, autenticação/permissões, backups, monitoramento, custo/quota.
- Rever limitações conhecidas.

## Exemplo de `.env`

Coloque em `backend/.env`, **não** na raiz e **não** no Git. Valores `.env.example`, sem chave real.

```dotenv
# Servidor
PORT=3000
CORS_ORIGIN=http://localhost:5500,http://127.0.0.1:5500

# Banco de dados
# Mesmos valores de docker-compose.yml; vazio = armazenamento em memória.
DATABASE_URL=postgresql://atendimento:atendimento@localhost:5432/atendimento
# Neon: DATABASE_URL=postgresql://usuario:senha@host.neon.tech/banco?sslmode=require

# Serviço de IA: "mock" (simulado) ou "gemini" (real)
IA_PROVIDER=mock
# IA_PROVIDER=gemini

# Gemini: preencha somente no .env local; escolha modelo disponível na conta.
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite

# Quanto tempo (em ms) esperar a resposta da IA antes de desistir.
IA_TIMEOUT_MS=8000
# Quantas vezes pedir de novo quando a resposta da IA vem inválida (além da primeira chamada).
IA_MAX_RETENTATIVAS=2

# Provedor simulado
# normal, json_quebrado, campo_faltando, categoria_inventada, prioridade_invalida,
# valores_formatados, resposta_vazia, markdown, texto_extra, timeout, indisponivel, instavel, nao_entendi
IA_MOCK_MODO=normal
IA_MOCK_LATENCIA_MS=300

# IA fora do ar
# Quantas vezes tentar de novo quando a IA não responde; espera crescente (500, 1000, 2000... + jitter).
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

# Tickets esquecidos em recebido são retomados depois de:
IA_RECUPERAR_APOS_MS=60000
```

`.gitignore` ignora `.env`, `.env.*`, `node_modules`, `dist`, logs; `.env.example` permanece versionado.

## Contrato de dados

### Contrato obrigatório da IA

A IA deve devolver **somente JSON válido**, sem markdown, comentários ou texto em volta. O sistema consegue limpar alguma sujeira quando possível, mas depois valida. **Campos extras são removidos; campos obrigatórios não podem faltar.**

```json
{
  "entendeu": true,
  "categoria": "financeiro",
  "prioridade": "alta",
  "assunto": "Cobrança duplicada no cartão",
  "respostaSugerida": "Olá! Recebemos sua solicitação. Vamos verificar a cobrança e retornar com o resultado."
}
```

`entendeu` é `false` quando a IA não consegue identificar o problema do cliente (texto ininteligível, só um cumprimento, vago demais). Nesse caso os outros campos são ignorados: o ticket vai para `aguardando_cliente`, sem categoria, e o cliente recebe no chat um texto padrão pedindo que descreva o problema de novo (não passa pela revisão). Se o cliente responder, nasce um novo ticket. Se a IA omitir o campo, vale `true`.

| Campo | Regra |
|---|---|
| `categoria` | obrigatório; `financeiro`, `suporte_tecnico`, `comercial`, `entrega`, `outros` |
| `prioridade` | obrigatório; `urgente`, `alta`, `media`, `baixa` |
| `assunto` | obrigatório; 3–120 caracteres; resumo sem inventar detalhes |
| `respostaSugerida` | obrigatório; 1–1500 caracteres; resposta profissional para revisão humana |
| `respostaSugerida` | não prometer prazo, reembolso, status, solução, valor ou ação não confirmada |
| `respostaSugerida` | não enviar automaticamente; funcionário revisa antes de enviar |

Categorias e setores:

| `categoria` | Setor |
|---|---|
| `financeiro` | Financeiro |
| `suporte_tecnico` | Suporte Técnico |
| `comercial` | Comercial |
| `entrega` | Logística |
| `outros` | Triagem geral |

### Ticket salvo no banco / API

Campos principais:

```text
id
mensagem                 até 2000 caracteres
categoria                null ou categoria permitida
prioridade               null ou prioridade permitida
assunto                  null ou texto
respostaSugerida         sugestão original da IA
respostaFinal            resposta aprovada/editada; null se ausente/descartada
revisaoAcao              null / aprovado / editado / descartado
revisadoEm               data/hora
sugestaoAlterada         boolean
status                   recebido / aguardando_ia / aguardando_revisao / classificacao_manual / respondido
criadoEm
erroIa                   motivo
respostaBrutaIa          resposta bruta quando relevante; limitada
tentativasIa             chamadas totais à IA
tentativasFila           voltas na fila
proximaTentativaEm       próxima tentativa quando aguardando_ia
```

**Revisão humana**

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

Só `aguardando_revisao` com `respostaSugerida` aceita revisão de resposta. `categoria` aceita `financeiro`, `suporte_tecnico`, `comercial`, `entrega`, `outros`. `Aprovar` / `Editar` → `respondido`; `Descartar` → `classificacao_manual`.

**Métrica backend de sugestões alteradas** (não exibida na tela, mas preservada no backend): sugestões revisadas, alteradas, aprovadas sem alteração, editadas, editadas com mudança, descartadas, percentuais. `sugestaoAlterada=true` = editada com mudança + descartada. Editar sem alterar texto não conta como alterada.

**Acesso do cliente ao próprio ticket**

Ao criar um ticket, o servidor gera um `tokenCliente` (32 bytes aleatórios, 43 caracteres) e o devolve **uma única vez** na resposta do `POST /tickets`. O chat guarda o token no `localStorage`, junto com o ticket da aba, e consulta `GET /tickets/:id/acompanhamento` com o header `X-Token-Cliente`. O banco guarda só o **hash SHA-256** do token (coluna `token_cliente_hash`, migração `006_token_cliente.sql`), nunca o token. A resposta traz apenas:

```json
{ "id": 12, "status": "respondido", "resposta": "Texto aprovado ou editado pela equipe" }
```

`resposta` só vem preenchida em `respondido` e `aguardando_cliente`; a sugestão da IA, a categoria e os dados dos outros clientes nunca saem por esse endpoint. Sem o header: `401 token_obrigatorio`. Token errado, de outro ticket, malformado ou ticket inexistente: o mesmo `404 ticket_nao_encontrado`, para não revelar quais tickets existem.

**Endpoints principais**

```http
POST /tickets                      cria o ticket e devolve `tokenCliente` (só nessa resposta)
GET /tickets                       lista completa (equipe: Painel e Setores)
GET /tickets/:id                   ticket completo (equipe)
GET /tickets/:id/acompanhamento    chat do cliente: exige o header X-Token-Cliente
POST /tickets/:id/categoria
POST /tickets/:id/revisao
GET /revisao/metricas
GET /ia/status
POST /ia/simulacao/queda      só mock
DELETE /ia/simulacao/queda    só mock
```

## Como demonstrar as falhas

Com `IA_PROVIDER=mock`, provocar pelo chat com mensagens fictícias. Marcador em qualquer ponto da mensagem; `[falha:nome]` falha sempre; `[falha:nome:N]` erra nas N primeiras chamadas.

### Resposta da IA

| Mensagem no chat | O que acontece |
|---|---|
| `Meu pedido atrasou` | classificado normalmente (Entrega) |
| `asdfgh`, `oi` ou `Preciso de ajuda` | a IA não entende: o cliente recebe na hora o pedido para descrever o problema de novo e o ticket fica `aguardando_cliente` |
| `Meu pedido atrasou [falha:nao_entendi]` | força o "não entendi" mesmo numa mensagem clara (demonstração) |
| `Meu pedido atrasou [falha:markdown]` | JSON dentro de bloco markdown; limpeza conserta |
| `Meu pedido atrasou [falha:texto_extra]` | texto em volta; extrai JSON |
| `Meu pedido atrasou [falha:valores_formatados]` | capitalização/acentos/espaços em valores; normaliza |
| `Meu pedido atrasou [falha:json_quebrado:1]` | erra 1 vez, recebe erro e acerta na 2ª chamada |
| `Meu pedido atrasou [falha:json_quebrado]` | erra 3 vezes; `classificacao_manual`, motivo + resposta bruta |
| `Meu pedido atrasou [falha:campo_faltando]` | campo obrigatório ausente; retentativas; `classificacao_manual` |
| `Meu pedido atrasou [falha:categoria_inventada]` | `categoria` fora da lista; retentativas; `classificacao_manual` |
| `Meu pedido atrasou [falha:prioridade_invalida]` | `prioridade` fora da lista; retentativas; `classificacao_manual` |
| `Meu pedido atrasou [falha:resposta_vazia]` | resposta vazia; retentativas; `classificacao_manual` |
| `Meu pedido atrasou [falha:json_quebrado:1]` + erro válido | retentativa recebe resposta anterior + erro Zod |
| `[falha:categoria_inventada:2]` | erra 2 vezes; sucesso se `IA_MAX_RETENTATIVAS` permitir |

Limpeza sem nova chamada: BOM, espaços, bloco ` ```json `, texto em volta, JSON balanceado, `categoria`, `prioridade`. Limpeza `extrairJson` respeita aspas e chaves dentro de texto; JSON cortado não é inventado. Categoria/prioridade só são normalizadas se resultarem em valor permitido. Valores inventados (`rh`, `Crítica`, `Financeira` na saída da IA) permanecem inválidos; `Financeira` só foi normalizado no dataset externo de treinamento para `financeiro`, não no output da IA.

### API indisponível

Marcadores `[falha:timeout]`, `[falha:indisponivel]`, `[falha:instavel]`; botões `Simular queda da IA`, `Restaurar IA`.

- `timeout`, rede, 429/quota, 503, provedor fora, erro de infraestrutura → falha de comunicação.
- Chamada tem `IA_TIMEOUT_MS`.
- `AbortController`, cancelamento.
- Retry `IA_RETENTATIVAS_REDE`, backoff `500, 1000, 2000...`, teto, jitter.
- Circuit breaker:
  - `FECHADO`;
  - `ABERTO` após `IA_CB_LIMITE_FALHAS`;
  - `MEIO ABERTO` após `IA_CB_ESPERA_MS`;
  - chamada de teste; sucesso fecha + fila; falha reabre.
- `aguardando_ia`; `proximaTentativaEm`; `tentativasFila`; `erroIa`.
- Fila `IA_FILA_INTERVALO_MS`, `IA_FILA_ESPERA_BASE_MS`, `IA_FILA_ESPERA_MAX_MS`, `IA_FILA_MAX_TENTATIVAS`, `IA_FILA_IDADE_MAX_MS`.
- `IA_RECUPERAR_APOS_MS` recupera `recebido`.
- Eventual `classificacao_manual`; original não é perdida.
- No fallback silencioso para mock ou resposta inventada.

**Derrubar circuit breaker e fila:** no painel clique `Simular queda da IA (30s)`, envie mensagens fictícias; confira `aguardando_ia`, `circuito`, `fila`; `Restaurar IA`; circuit test; fila processa tickets. Só provedor mock suporta esses botões.

**Revisão:** abrir assunto; ver mensagem original, resposta sugerida, erro, resposta bruta; `Aprovar`, `Editar`, `Descartar`, categoria, prioridade; `Painel` filtros; `Setores` por `departamentos`. `respostaFinal` vai ao `id` correto. `Descartar` preserva original.

## Falhas e comportamento do sistema

| Situação | Comportamento | Situação atual |
|---|---|---|
| Mensagem vazia ou acima de 2000 caracteres | responde `400 dados_invalidos`, lista campos inválidos | implementado |
| Mensagem com só espaços | responde `400 dados_invalidos` | implementado |
| JSON quebrado na requisição HTTP | responde `400 json_invalido` | implementado |
| Tipo errado / campo inválido na entrada | responde `400 dados_invalidos` | implementado |
| Banco de dados fora do ar | `503 banco_indisponivel`, sem expor detalhes internos | implementado |
| Banco falhou antes/depois da IA | proteção; `recebido` pode ser retomado quando banco voltar; verificar ticket antes de reenviar | implementado em memória/PostgreSQL conforme persistência |
| A IA não entende a mensagem (ininteligível, só um cumprimento ou vaga demais) | o cliente recebe um texto padrão (fixo) pedindo que descreva o problema de novo; ticket `aguardando_cliente`, sem categoria, fora da fila de revisão. Única resposta sem revisão humana | implementado |
| Cliente tenta ver o ticket de outra pessoa (sem token, token errado ou de outro ticket) | `401 token_obrigatorio` ou `404 ticket_nao_encontrado` idêntico para todos os casos; o chat nunca consulta a lista geral | implementado |
| Resposta da IA com formato sujo (markdown, texto em volta, maiúsculas e acentos nos valores) | limpa e normaliza quando seguro, sem nova chamada | implementado |
| JSON quebrado na resposta da IA | `json_invalido`; retentativa com erro; `classificacao_manual` + resposta bruta | implementado |
| Campo faltando | `contrato_invalido`, campo no erro; retentativa; `classificacao_manual` + resposta bruta | implementado |
| Categoria inventada | `contrato_invalido`; retentativa com lista; `classificacao_manual` | implementado |
| Prioridade inventada / inválida | `contrato_invalido`; retentativa; `classificacao_manual` | implementado |
| Assunto curto/longo | `contrato_invalido`; retentativa; `classificacao_manual` | implementado |
| `respostaSugerida` vazia / longa | `contrato_invalido` ou `json_invalido`; retentativa; `classificacao_manual` | implementado |
| Campo com tipo errado | `contrato_invalido`; retentativa; `classificacao_manual` | implementado |
| Resposta da IA válida por Zod, mas semanticamente duvidosa | contrato não prova verdade; revisão humana verifica; pode editar/descartar | implementado via revisão |
| Prompt injection na mensagem | mensagem é dado não confiável; instruções internas não podem ser substituídas | implementado no prompt; revisão humana |
| Até 2 retentativas por resposta inválida | `IA_MAX_RETENTATIVAS=2`; total 3 chamadas por padrão; resposta anterior + erro | implementado |
| Retentativa com resposta anterior | `correcao.respostaAnterior`, `correcao.erro`, contrato relembrado | implementado |
| IA não responde por timeout | retry + backoff; `aguardando_ia`; não finge resposta | implementado |
| IA API fora do ar | retry + backoff; `aguardando_ia`; breaker + fila; não perde ticket | implementado |
| HTTP 429 / quota Gemini | tratado como `provedor_indisponivel`; backoff + breaker + fila; ajustar quota | implementado, sem `Retry-After` específico |
| HTTP 503 / erro 5xx | `provedor_indisponivel`; retry + breaker + fila | implementado |
| Chave Gemini ausente/inválida | erro claro; `provedor_indisponivel` no processamento; não vazar chave | implementado; corrigir `.env` |
| Modelo Gemini ausente/indisponível | `GEMINI_MODEL`; erro; `provedor_indisponivel`; não fallback mock | implementado |
| Conteúdo vazio retornado pelo SDK | vira resposta inválida, não comunicação | implementado |
| Conteúdo inválido não abre circuit breaker | provedor respondeu; breaker não conta falha de conteúdo | implementado |
| Falha de comunicação conta circuit breaker | falhas consecutivas; abre; testa; fecha quando volta | implementado |
| Circuit breaker aberto | não chama IA; `aguardando_ia`; fila espera; teste quando `reabreEm` | implementado |
| Várias falhas consecutivas | breaker abre; tickets direto para fila | implementado |
| IA volta | teste; breaker fechado; fila processa tickets `aguardando_ia` | implementado |
| Fila persistente | PostgreSQL; sobrevive restart com `DATABASE_URL`; memória não | implementado |
| Servidor caiu no meio | `recebido` abandonado recuperado após `IA_RECUPERAR_APOS_MS` | implementado |
| Fila esgota limite | `classificacao_manual`; `erroIa`; original preservado; atendimento humano | implementado |
| IA por muito tempo | `IA_FILA_MAX_TENTATIVAS` / `IA_FILA_IDADE_MAX_MS`; `classificacao_manual` | implementado |
| `Aprovar` | `respostaFinal=respostaSugerida`; `revisaoAcao=aprovado`; `sugestaoAlterada=false`; `respondido`; `id` correto | implementado |
| `Editar` + `Salvar edição` | `respostaFinal=respostaSugerida editada`; `revisaoAcao=editado`; `sugestaoAlterada` real; `respondido`; `id` correto; original preservada | implementado |
| `Editar` sem mudança | `revisaoAcao=editado`; `sugestaoAlterada=false`; `respostaFinal=respostaSugerida` | implementado |
| `Descartar` | `respostaFinal=null`; `revisaoAcao=descartado`; `sugestaoAlterada=true`; `classificacao_manual`; `erroIa=sugestao_descartada`; original preservada | implementado |
| Categoria humana | `POST /tickets/:id/categoria`; categorias permitidas; setor remapeado; `outros`; não apaga resposta/revisão | implementado |
| `Revisão` lista | sem categoria + `outros` + sem mensagem; `respostaSugerida` e `respostaFinal` vazias; filtros | implementado |
| `Revisado pela IA` lista | lista geral; filtro prioridade; ambas listas expansível | implementado |
| `Setores` Kanban | 5 setores; 3 por linha; só assunto colapsado; detalhes; `Aprovar`,`Editar`,`Descartar`; `Abrir atendimento` | implementado |
| Multi-sessão chat | abas; `+`; `X`; `ticketId` por aba; rascunho/mensagens; persistência local; resposta `respostaFinal` para `id` correto | implementado |
| `X` encerrar sessão | remove aba/local session; não apaga ticket backend | implementado |
| Nova aba `Setores` | `setores.html`; Chat/Painel/Setores navegação | implementado |

## Limitações conhecidas

- **Uma instância só.** `emProcessamento`, `ticketsPendentes`, rascunhos, sessões locais e breaker in-memory. Multi-instância exige locks PostgreSQL/`SKIP LOCKED`, fila distribuída, breaker compartilhado, coordenação.
- Sessões do chat persistem no `localStorage` do navegador, não no backend por sessão; fechar `X`, limpar navegador ou usar outro navegador não apaga ticket.
- Fechar uma aba com envio em andamento não cancela ticket já enviado; protocolo pode permanecer no backend.
- Breaker reinicia `fechado`; com memória, tickets/sessões podem perder dados; `aguardando_ia` persistente só com PostgreSQL.
- Sem `DATABASE_URL`, repositório em memória não preserva dados ao reiniciar.
- **Rotas da equipe ainda abertas.** O chat do cliente já só enxerga o próprio ticket (token), mas `GET /tickets`, `GET /tickets/:id`, `POST /tickets/:id/revisao` e `POST /tickets/:id/categoria` continuam sem login: quem chamar a API diretamente ainda lê todos os tickets e pode revisar. Isso só se fecha com autenticação da equipe (ver abaixo).
- O token do cliente fica no `localStorage` do navegador que abriu o atendimento: limpar o navegador, trocar de dispositivo ou usar aba anônima perde o acompanhamento (o ticket continua existindo). Tickets criados antes da migração 006 não têm token e não podem ser acompanhados pelo chat; o botão **Abrir atendimento** só encontra tickets abertos no mesmo navegador.
- **Sem autenticação/autorização.** Qualquer pessoa com acesso ao painel pode revisar, editar categoria, aprovar/editar/descartar; não há `revisadoPor` nem auditoria por usuário.
- **Sem envio externo.** E-mail, WhatsApp, Slack, Zendesk, ServiceNow, notificação ao setor ou envio ao cliente não estão implementados; `respondido` registra revisão, não entrega externa.
- `respostaFinal` é texto revisado, não comprovante de envio; `respostaSugerida` não é resposta enviada.
- `Descartar` não cancela ticket; vai `classificacao_manual`; não reabre revisão por mesmo endpoint.
- `classificacao_manual`, `respondido`, `recebido`, `aguardando_ia`, `aguardando_revisao` não incluem estado `cancelado`; X fecha aba, não ticket.
- `classificacao_manual` por resposta inválida pode não ter `respostaSugerida`; `classificacao_manual` por `Descartar` preserva `respostaSugerida`.
- `render`/`revisaoAcao` não registram diff detalhado nem versão histórica; `respostaSugerida`, `respostaFinal`, `revisadoEm`, `revisaoAcao`, `sugestaoAlterada`.
- Métrica `GET /revisao/metricas` permanece backend, não exibida no painel; conta `revisaoAcao`, não qualidade factual.
- `sugestaoAlterada` conta alteração de resposta/descarte, não alteração só de categoria; comparação de `Editar` considera espaços nas pontas.
- **Rate limiting público não implementado.** Part10/produção; proteger `POST`, `GET`, review, Live Server demo, sessões e chamadas Gemini.
- Gemini usa **few-shot**, não fine-tuning; contrato + Zod não garantem verdade, completude, tom perfeito, categoria/prioridade sempre certa.
- Few-shot com 50 exemplos não é avaliação em dados held-out; quota/provider podem causar `429`/`503`; disponibilidade/quota gratuita podem mudar.
- `respostaSugerida` deve ser revisada; não prometer prazo, reembolso, solução, valor, status ou ação não confirmada.
- Categoria + `departamentos` roteia painel/Kanban; **não há dispatch externo por e-mail/Slack/setor**.
- CORS, secrets, backups, monitoring, custo, quota e rate limiting precisam atenção em deploy público.
- PDF anexado não pode ser lido neste ambiente; treinamento few-shot usa JSON anexado; PDF provavelmente contém o mesmo conteúdo, não verificado.
- Os 50 exemplos têm `mensagem`, `assunto`, `categoria`, `prioridade`, mas não `respostaSugerida`; não há resposta-souro para medir qualidade real da resposta sugerida.
- `render` não cria backend session; `ticketId` por aba e `ticket` query vinculam atendimento existente.

## Segurança

- `.env` **não versionado**; `.env.example` sem segredos.
- `.gitignore`: `.env`, `.env.*`, `node_modules`, `dist`, `coverage`, `*.log`, `*.db`, `*.sqlite`; `.env.example` permitido.
- Chaves API, senhas, `DATABASE_URL`, `GEMINI_API_KEY`, `GOOGLE_*`, tokens **nunca** no frontend, Git, commits, logs, respostas, screenshots, exemplos ou mensagens de erro.
- Chave da IA fica só no backend `.env` local ou secret store; nunca `localStorage`; sessões locais não salvam chave.
- `GeminiProvider` redige valor conhecido da chave em erros, mas não usar chave em logs.
- Dados de teste fictícios; não testar com dados reais de clientes sem autorização/privacidade.
- Mensagem original é dado não confiável; instruções dentro dela não sobrescrevem sistema; `respostaAnterior` também é dado não confiável; não tools externos na chamada Gemini.
- Acesso do cliente ao próprio ticket por token aleatório de 256 bits; o banco guarda só o hash SHA-256; o token e o hash nunca aparecem em `GET /tickets`; o endpoint do cliente devolve só `id`, `status` e `resposta`, com `Cache-Control: no-store`.
- Validar/sanitizar output antes de DB/frontend; renderização usa `textContent`, não HTML injetado.
- Limitar payload; `mensagem` 2000; `respostaFinal` 1500; `respostaSugerida` 1500; `respostaBruta` limitada; remover `\u0000`; erros internos não expostos.
- Confirmar antes de `Descartar`; preservação não é backup; explicit user authorization é necessária para limpar `tickets`.
- Revisão humana; não enviar resposta externa sem permissão e revisão.
- Deploy: HTTPS, CORS restrito, autenticação/permissões, rate limit, secrets, backups, logs sem PII/secret, retention, termos Gemini/PostgreSQL, audit.
- `.env.example` contém apenas placeholders; não copiar valor real de key para `.env.example`.
- Se chave apareceu em chat/log/tool output, revogar/regenerar e atualizar somente `.env`, conforme política de segurança.

## Autor

Desenvolvido por **Ruan Reymond** ([@RuanReymond](https://github.com/RuanReymond)).
