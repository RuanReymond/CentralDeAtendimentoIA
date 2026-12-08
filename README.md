# Central de Atendimento com IA

Sistema de atendimento em que o cliente descreve o problema num chat, o backend usa uma IA para
**classificar** a mensagem (categoria, prioridade e assunto), encaminha ao departamento certo e
**sugere uma resposta** para o funcionário revisar antes de enviar. Tudo fica registrado num banco de
dados e é exibido num painel de acompanhamento.

O foco do projeto não é só chamar uma IA, e sim **tratar bem o que acontece ao redor dela**:

- como **validar** a resposta da IA antes de confiar nela;
- o que fazer quando a resposta vem **inválida** (JSON quebrado, campo faltando, categoria inventada);
- como o sistema se comporta quando a **API da IA fica indisponível**.

## Fluxo

```mermaid
flowchart LR
  C[Cliente no chat] -->|POST /tickets| B[Backend]
  B -->|salva como recebido| D[(PostgreSQL)]
  B --> CB{Circuit breaker}
  CB -->|fechado| IA[IA]
  CB -->|aberto| Q[Fila: aguardando_ia]
  IA -->|sem resposta: espera crescente e nova tentativa| IA
  IA -->|continua sem resposta| Q
  Q -->|a IA voltou| CB
  IA --> L[Limpeza e validação]
  L -->|válida| D
  L -->|inválida| R{Ainda há tentativas?}
  R -->|sim: reenvia o erro à IA| IA
  R -->|não| M[Classificação manual com a resposta bruta guardada]
  M --> D
  Q --> D
  D --> P[Painel de acompanhamento]
  P --> F[Funcionário aprova, edita ou descarta]
```

O ticket é gravado **antes** de qualquer chamada à IA, então o cliente nunca perde a mensagem,
mesmo que a IA esteja fora do ar: o ticket espera na fila e é processado sozinho quando ela volta.
O padrão é um provedor simulado, que pode falhar de propósito. A **etapa 8** acrescenta `GeminiProvider`, pela mesma interface, com `IA_PROVIDER=gemini`; o modo `mock` continua disponível para comparação e testes.

## Status do projeto

- [x] 1. Estrutura do repositório (frontend e backend)
- [x] 2. Backend base: Node.js, TypeScript e Express (criar e listar tickets)
- [x] 3. Banco PostgreSQL, migrações e contrato Zod da resposta da IA
- [x] 4. Frontend ligado à API, com atualização automática do painel
- [x] 5. Serviço de IA com provedor simulado (que pode falhar de propósito)
- [x] 6. Validação da resposta e tratamento de resposta inválida
- [x] 7. API da IA indisponível: timeout, retentativas, circuit breaker e fila
- [x] 8. IA real gratuita (Gemini) usando a mesma interface
- [x] 9. Revisão: categoria, aprovar, editar ou descartar resposta; lista de pendentes/`outros`/sem resposta
- [ ] 10. Testes dos cenários de falha, documentação e deploy da demonstração

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Frontend | HTML, CSS e JavaScript puro |
| Backend | Node.js, TypeScript, Express 5 |
| Validação | Zod |
| Banco de dados | PostgreSQL (Neon na nuvem ou Docker local) |
| Testes | Vitest e Supertest |
| IA | `MockProvider` + `GeminiProvider` (`@google/genai`); provedor por `IA_PROVIDER` |

## Estrutura do repositório

```
├── frontend/
│   ├── index.html          chat do cliente
│   ├── painel.html         painel de acompanhamento
│   ├── css/style.css
│   └── js/                 api.js, dados.js, chat.js, painel.js
├── backend/
│   ├── src/
│   │   ├── ai/             IA: provedor simulado, validação, circuit breaker e fila
│   │   ├── db/             conexão, migrações e repositório PostgreSQL
│   │   ├── middlewares/    tratamento de erros
│   │   ├── tickets/        tipos, validação, rotas e repositório em memória
│   │   └── app.ts, config.ts, server.ts
│   ├── package.json, tsconfig.json, .env.example
│   └── README.md           detalhes da API e do provedor de IA
├── docker-compose.yml      PostgreSQL local (opcional)
└── README.md
```

## Como rodar

**Requisitos:** Node.js 20 ou superior e um PostgreSQL (Docker ou um banco gratuito no Neon).

```bash
# 1. Banco local com Docker (pule se for usar o Neon)
docker compose up -d

# 2. Backend
cd backend
npm install
cp .env.example .env        # Windows (PowerShell): Copy-Item .env.example .env
# edite o .env e confira o DATABASE_URL
npm run db:migrate          # cria e atualiza as tabelas
npm run dev                 # API em http://localhost:3000
```

3. **Frontend:** abra a pasta `frontend/` no VS Code e inicie o `index.html` com a extensão
   Live Server (porta 5500). O painel fica em `painel.html`. Se usar outra porta, ajuste
   `CORS_ORIGIN` no `.env` do backend.

Para rodar os testes: `cd backend && npm test`. Os testes do banco só rodam se houver `DATABASE_URL`,
e usam um schema temporário, sem mexer nos seus dados.

## Como demonstrar as falhas

Com a IA simulada, dá para provocar cada falha pelo próprio chat, escrevendo um marcador na mensagem:

| Mensagem no chat | O que acontece |
|---|---|
| `Meu pedido atrasou` | classificado normalmente (Entrega) |
| `Meu pedido atrasou [falha:markdown]` | a IA devolve o JSON dentro de um bloco markdown; a limpeza conserta |
| `Meu pedido atrasou [falha:json_quebrado:1]` | a IA erra uma vez, recebe o erro de volta e acerta na 2ª chamada |
| `Meu pedido atrasou [falha:json_quebrado]` | a IA erra 3 vezes; o ticket vai para classificação manual com a resposta bruta guardada |
| `Meu pedido atrasou [falha:timeout]` | a IA não responde; tenta de novo com espera crescente e o ticket vai para a fila `aguardando_ia` |

**Derrubar a IA de verdade (circuit breaker e fila):** no painel, clique em "Simular queda da IA (30s)" e escreva
algumas mensagens no chat. Todos os clientes recebem o protocolo na hora, os tickets ficam em "Aguardando IA", o
circuit breaker abre (faixa vermelha no painel) e a IA deixa de ser chamada. Clique em "Restaurar IA": o circuito
faz uma chamada de teste, fecha, e a fila classifica os tickets sozinha.

No painel, clique no assunto de um ticket para ver a resposta sugerida e, nos que falharam, o motivo e a
última resposta bruta da IA. A seção **Revisão** lista casos sem categoria, com categoria `outros` ou sem
mensagem para responder. Abaixo, **Revisado pela IA** mostra a lista geral, com filtro de prioridade.
Ao abrir um caso, você pode trocar a **categoria**; tickets `aguardando_revisao`
têm **Aprovar**, **Editar**, **Descartar**; a sugestão original é preservada, a resposta aprovada/editada
vai para `respostaFinal`. A lista completa de modos está em `backend/README.md`.

## Contrato de dados

A IA deve devolver exatamente este formato (validado com Zod; qualquer coisa diferente é tratada
como resposta inválida):

```json
{
  "categoria": "financeiro",
  "prioridade": "alta",
  "assunto": "Cobrança duplicada no cartão",
  "respostaSugerida": "Olá! Vamos verificar a cobrança e retornamos em até 1 dia útil."
}
```

| Campo | Valores permitidos |
|---|---|
| categoria | `financeiro`, `suporte_tecnico`, `comercial`, `entrega`, `outros` |
| prioridade | `urgente`, `alta`, `media`, `baixa` |
| status do ticket | `recebido`, `aguardando_ia`, `aguardando_revisao`, `classificacao_manual`, `respondido` |

## Falhas e comportamento do sistema

| Situação | Comportamento | Situação atual |
|---|---|---|
| Mensagem vazia ou acima de 2000 caracteres | responde 400 com a lista de campos inválidos | implementado |
| JSON quebrado na requisição | responde 400 `json_invalido` | implementado |
| Banco de dados fora do ar | responde 503 `banco_indisponivel`, sem expor detalhes internos | implementado |
| Resposta da IA com formato sujo (markdown, texto em volta, maiúsculas e acentos nos valores) | limpa e normaliza, sem nova chamada | implementado |
| Resposta da IA inválida (JSON quebrado, campo faltando, valor fora da lista) | pede de novo até 2 vezes, enviando à IA o erro; se persistir, `classificacao_manual` com o motivo e a resposta bruta guardados | implementado |
| IA que não responde (timeout ou API fora do ar) | tenta de novo na hora com espera crescente; se continuar, o ticket vai para a fila `aguardando_ia` | implementado |
| Várias falhas de comunicação seguidas com a IA | o circuit breaker abre: a IA deixa de ser chamada (nada de esperar timeout) e os tickets vão direto para a fila | implementado |
| IA volta | o circuito faz uma chamada de teste; se der certo, fecha, e a fila processa os tickets sozinha | implementado |
| IA fora do ar por muito tempo | depois de 8 voltas na fila, ou 10 minutos de espera, o ticket vai para `classificacao_manual` | implementado |
| Servidor caiu, ou o banco falhou, no meio do processamento | tickets esquecidos em `recebido` são retomados pela fila | implementado |

## Limitações conhecidas

- Funciona com **uma instância** do backend: o controle de "ticket em processamento" e o estado do circuit breaker ficam na memória.
- O estado do circuit breaker volta a "fechado" quando o servidor reinicia; a fila não se perde, porque fica no banco.

## Segurança

- O arquivo `.env` não é versionado. Chaves de API e senhas ficam só nele, no backend.
- A chave da IA nunca vai para o frontend nem para o repositório.
- Os dados de demonstração são fictícios.

## Autor

Desenvolvido por Ruan Reymond ([@RuanReymond](https://github.com/RuanReymond)).