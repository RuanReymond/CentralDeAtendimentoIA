# Central de Atendimento com IA

Aplicação de atendimento que recebe a mensagem de um cliente, transforma o contato em um ticket e usa inteligência artificial para auxiliar na triagem.

O sistema identifica o assunto, a categoria, a prioridade e o setor responsável. Em seguida, gera uma resposta sugerida para que um atendente revise antes de qualquer envio.

> A IA não responde automaticamente ao cliente. A decisão final permanece com o atendente.

## Documentação

- [Documentação completa](docs/README.md)
- [Arquitetura em português](docs/pt-BR/arquitetura.md) · [Architecture in English](docs/en/architecture.md)
- [Guia de desenvolvimento em português](docs/pt-BR/desenvolvimento.md) · [Development guide in English](docs/en/development.md)

As capturas de tela da aplicação estão disponíveis em [`docs/assets`](docs/assets).

## Como funciona

```text
Cliente envia uma mensagem
          ↓
Backend cria o ticket
          ↓
IA classifica o atendimento
          ↓
Sistema valida a resposta
          ↓
Atendente revisa no painel
          ↓
Resposta aprovada ou editada
```

### Fluxo principal

1. O cliente descreve o problema no chat.
2. A API salva a mensagem como um ticket.
3. A IA sugere assunto, categoria, prioridade e resposta.
4. O backend valida os dados recebidos antes de salvá-los.
5. O atendente revisa a sugestão no Painel ou em Setores.
6. A sugestão pode ser aprovada, editada ou descartada.

Quando a IA está indisponível ou retorna dados inválidos, o ticket é preservado e pode aguardar uma nova tentativa ou ser encaminhado para classificação manual.

## Funcionalidades

- Chat com múltiplas sessões de atendimento.
- Painel para acompanhar e revisar tickets.
- Kanban organizado por setor.
- Classificação por categoria e prioridade.
- Sugestão de resposta com IA.
- Revisão humana com aprovação, edição ou descarte.
- Histórico separado entre `respostaSugerida` e `respostaFinal`.
- Provedor simulado para testes sem consumir API.
- Tratamento de timeout, retentativas, fila e circuit breaker.

## Tecnologias utilizadas

| Área | Tecnologias |
| --- | --- |
| Frontend | HTML, CSS e JavaScript puro |
| Backend | Node.js, TypeScript e Express |
| Inteligência artificial | Google Gemini e provedor Mock |
| Validação | Zod |
| Banco de dados | PostgreSQL e SQL migrations |
| Testes | Vitest e Supertest |
| Ambiente | Docker Compose e Live Server |

## Estrutura do projeto

```text
.
├── frontend/
│   ├── index.html       # Chat
│   ├── painel.html      # Painel de atendimento
│   ├── setores.html     # Kanban por setor
│   ├── css/
│   └── js/
├── backend/
│   ├── src/ai/          # Integração, validação e resiliência da IA
│   ├── src/tickets/     # Tickets, rotas e repositórios
│   ├── src/revisao/     # Revisão humana
│   ├── src/db/          # Banco e migrations
│   └── package.json
├── docker-compose.yml
└── README.md
```

## Como executar

### Pré-requisitos

- Node.js 20+;
- npm;
- PostgreSQL ou Docker;
- Live Server, para executar o frontend.

### Backend

```bash
cd backend
npm install
cp .env.example .env
npm run db:migrate
npm run dev
```

No PowerShell, use `Copy-Item .env.example .env` no lugar de `cp`.

A API será executada em `http://localhost:3000`.

### Banco local com Docker

Na raiz do projeto:

```bash
docker compose up -d
```

Também é possível usar um PostgreSQL externo informando `DATABASE_URL` no arquivo `backend/.env`. Sem essa variável, o projeto utiliza armazenamento em memória.

### Frontend

Abra a pasta `frontend` com Live Server:

- Chat: `http://localhost:5500/index.html`
- Painel: `http://localhost:5500/painel.html`
- Setores: `http://localhost:5500/setores.html`

## Configuração da IA

Para usar o provedor simulado:

```env
IA_PROVIDER=mock
IA_MOCK_MODO=normal
```

Para usar o Google Gemini:

```env
IA_PROVIDER=gemini
GEMINI_API_KEY=sua-chave
GEMINI_MODEL=gemini-3.5-flash-lite
```

A chave deve ficar somente no arquivo `backend/.env` e nunca ser versionada.

## Testes e build

```bash
cd backend
npm test
npm run typecheck
npm run build
```

Os testes cobrem validação de contratos, classificação, falhas da IA, retentativas, fila, circuit breaker, persistência e revisão humana.

## Endpoints principais

| Método | Endpoint | Descrição |
| --- | --- | --- |
| `POST` | `/tickets` | Cria um ticket |
| `GET` | `/tickets` | Lista os tickets |
| `GET` | `/tickets/:id` | Consulta um ticket |
| `POST` | `/tickets/:id/revisao` | Aprova, edita ou descarta uma sugestão |
| `POST` | `/tickets/:id/categoria` | Altera a categoria do ticket |
| `GET` | `/revisao/metricas` | Consulta métricas de revisão |
| `GET` | `/health` | Verifica a saúde da API |

## Limitações atuais

- Não possui autenticação e autorização de usuários.
- Não envia respostas por e-mail, WhatsApp ou outros canais externos.
- Sessões do chat são mantidas localmente no navegador.
- Para produção, ainda são necessários rate limiting, monitoramento, backups e controle de acesso.

## Autor

Desenvolvido por **Ruan Reymond** — [GitHub](https://github.com/RuanReymond).
