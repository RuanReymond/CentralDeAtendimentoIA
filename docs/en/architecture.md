# Architecture

## Overview

Central de Atendimento com IA is a web application composed of three main parts:

1. **Frontend:** chat, ticket dashboard and department board.
2. **Backend:** API responsible for tickets, classification, review and persistence.
3. **AI and infrastructure:** Mock or Gemini provider, optional PostgreSQL, queue and resilience mechanisms.

```text
Customer
   |
   v
Frontend -> Express API -> Ticket repository -> PostgreSQL or memory
                              |
                              v
                         AI provider
                              |
                              v
                    validation + human review
```

## Ticket flow

1. The customer sends a message in the chat.
2. The backend validates and stores the ticket before calling the AI.
3. The provider returns the subject, category, priority and suggested reply.
4. The response is cleaned and validated with Zod.
5. The ticket appears in the dashboard and its department.
6. An operator approves, edits or discards the suggestion.
7. The original suggestion remains separate from the final response.

## AI resilience

The backend distinguishes invalid model responses from communication failures:

- invalid response: retry with validation feedback;
- timeout or outage: retry with backoff;
- consecutive failures: circuit breaker;
- unavailable AI: ticket enters the `aguardando_ia` queue;
- exhausted attempts: manual classification.

This prevents message loss and avoids presenting invented answers to customers.

## Main components

| Component | Responsibility |
| --- | --- |
| `frontend/index.html` | Chat and support sessions |
| `frontend/painel.html` | Ticket tracking and review |
| `frontend/setores.html` | Department Kanban board |
| `backend/src/tickets` | Contracts, routes and repositories |
| `backend/src/ai` | Providers, schema, retry, queue and circuit breaker |
| `backend/src/revisao` | Approval, editing, rejection and metrics |
| `backend/src/db` | PostgreSQL and migrations |

## AI providers

The project uses a common provider interface:

- `MockProvider`: default for local development, predictable and free;
- `GeminiProvider`: real integration prepared for future use;
- another paid provider can be added by implementing the same interface.

## Human review

The AI creates a suggestion, not a final answer. The operator can approve, edit or discard it. The project does not currently send messages through email, WhatsApp or other external channels.

## Known roadmap

- Publish a functional online version.
- Adopt Gemini or another paid provider as the main option.
- Allow operators to write directly in the chat.
- Allow operators to request an AI-assisted reply inside the chat.
- Add authentication, authorization and access control.
