# Development and setup

## Requirements

- Node.js 20+;
- npm;
- local Docker/PostgreSQL or an external PostgreSQL database;
- Live Server or another static server for the frontend.

## Installation

From the project root, start the local database if needed:

```bash
docker compose up -d
```

Then install and configure the backend:

```bash
cd backend
npm install
cp .env.example .env
npm run db:migrate
npm run dev
```

On PowerShell, use `Copy-Item .env.example .env` instead of `cp`.

The backend runs at `http://localhost:3000`.

Open `frontend` with Live Server:

- Chat: `http://localhost:5500/index.html`
- Dashboard: `http://localhost:5500/painel.html`
- Departments: `http://localhost:5500/setores.html`

## Main environment variables

```env
PORT=3000
CORS_ORIGIN=http://localhost:5500,http://127.0.0.1:5500
DATABASE_URL=postgresql://atendimento:atendimento@localhost:5432/atendimento
IA_PROVIDER=mock
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

The Mock provider is the default. The Gemini key must stay in `backend/.env` and must never be committed.

## Backend commands

```bash
npm run dev          # development with reload
npm run build        # compile TypeScript
npm run start        # run the compiled version
npm run typecheck    # type checking
npm test             # run tests
npm run db:migrate   # apply migrations
```

## Main API

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/tickets` | Creates a ticket |
| `GET` | `/tickets` | Lists tickets |
| `GET` | `/tickets/:id` | Retrieves a ticket |
| `POST` | `/tickets/:id/revisao` | Approves, edits or discards a suggestion |
| `POST` | `/tickets/:id/categoria` | Updates the category |
| `GET` | `/revisao/metricas` | Retrieves review metrics |
| `GET` | `/ia/status` | Retrieves AI and queue status |
| `GET` | `/health` | Checks API health |

## Tests

The test suite covers input and output contracts, classification, invalid responses, retries, timeouts, circuit breaker, queue, persistence and human review.

```bash
cd backend
npm test
npm run typecheck
npm run build
```

PostgreSQL tests require a valid `DATABASE_URL`. Without a database, connection-dependent tests should not be interpreted as business-logic failures.

## Good practices

- Never commit `.env`, API keys or credentials.
- Use fictional data in tests and demonstrations.
- Do not treat an AI response as truth without human review.
- For production, add authentication, authorization, HTTPS, rate limiting, backups and monitoring.
