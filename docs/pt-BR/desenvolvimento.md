# Desenvolvimento e execução

## Requisitos

- Node.js 20+;
- npm;
- PostgreSQL local, Docker ou banco PostgreSQL externo;
- Live Server ou outro servidor estático para o frontend.

## Instalação

Na raiz do projeto, para iniciar o banco local:

```bash
docker compose up -d
```

Depois, instale e configure o backend:

```bash
cd backend
npm install
cp .env.example .env
npm run db:migrate
npm run dev
```

No PowerShell, use `Copy-Item .env.example .env` no lugar de `cp`.

O backend roda em `http://localhost:3000`.

Abra `frontend` com Live Server:

- Chat: `http://localhost:5500/index.html`
- Painel: `http://localhost:5500/painel.html`
- Setores: `http://localhost:5500/setores.html`

## Variáveis principais

```env
PORT=3000
CORS_ORIGIN=http://localhost:5500,http://127.0.0.1:5500
DATABASE_URL=postgresql://atendimento:atendimento@localhost:5432/atendimento
IA_PROVIDER=mock
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

O modo `mock` é o padrão. A chave do Gemini deve ficar somente em `backend/.env` e nunca ser versionada.

## Comandos do backend

```bash
npm run dev          # desenvolvimento com reload
npm run build        # compila TypeScript
npm run start        # executa a versão compilada
npm run typecheck    # verifica tipos
npm test             # executa os testes
npm run db:migrate   # aplica as migrations
```

## API principal

| Método | Endpoint | Descrição |
| --- | --- | --- |
| `POST` | `/tickets` | Cria um ticket |
| `GET` | `/tickets` | Lista tickets |
| `GET` | `/tickets/:id` | Consulta um ticket |
| `POST` | `/tickets/:id/revisao` | Aprova, edita ou descarta uma sugestão |
| `POST` | `/tickets/:id/categoria` | Atualiza a categoria |
| `GET` | `/revisao/metricas` | Consulta métricas de revisão |
| `GET` | `/ia/status` | Consulta o estado da IA e da fila |
| `GET` | `/health` | Verifica a saúde da API |

## Testes

Os testes cobrem contratos de entrada e saída, classificação, resposta inválida, retentativas, timeout, circuit breaker, fila, persistência e revisão humana.

```bash
cd backend
npm test
npm run typecheck
npm run build
```

Testes de PostgreSQL precisam de uma `DATABASE_URL` válida. Sem banco, os testes que dependem de conexão externa não devem ser interpretados como falha da regra de negócio.

## Boas práticas

- Não versionar `.env`, chaves ou credenciais.
- Usar dados fictícios em testes e demonstrações.
- Não tratar a resposta da IA como verdade sem revisão.
- Para produção, adicionar autenticação, autorização, HTTPS, rate limiting, backups e monitoramento.
