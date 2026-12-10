# Arquitetura

## Visão geral

A Central de Atendimento com IA é uma aplicação web dividida em três partes:

1. **Frontend:** chat, painel de acompanhamento e quadro de setores.
2. **Backend:** API responsável por tickets, classificação, revisão e persistência.
3. **IA e infraestrutura:** provedor Mock ou Gemini, PostgreSQL opcional, fila e mecanismos de resiliência.

```text
Cliente
  |
  v
Frontend -> API Express -> Ticket repository -> PostgreSQL ou memória
                              |
                              v
                       Provedor de IA
                              |
                              v
                   validação + revisão humana
```

## Fluxo de um ticket

1. O cliente envia uma mensagem no chat.
2. O backend valida e salva o ticket antes de chamar a IA.
3. O provedor retorna assunto, categoria, prioridade e resposta sugerida.
4. A resposta é limpa e validada com Zod.
5. O ticket aparece no Painel e no setor correspondente.
6. O atendente aprova, edita ou descarta a sugestão.
7. A resposta sugerida original permanece separada da resposta final.

## Resiliência da IA

O backend diferencia respostas inválidas de falhas de comunicação:

- resposta inválida: nova tentativa com o erro de validação;
- timeout ou indisponibilidade: retry com backoff;
- falhas consecutivas: circuit breaker;
- IA indisponível: ticket em fila `aguardando_ia`;
- limite de tentativas atingido: classificação manual.

Isso evita perder mensagens e evita apresentar uma resposta inventada ao cliente.

## Componentes principais

| Componente | Responsabilidade |
| --- | --- |
| `frontend/index.html` | Chat e sessões de atendimento |
| `frontend/painel.html` | Acompanhamento e revisão de tickets |
| `frontend/setores.html` | Visualização Kanban por setor |
| `backend/src/tickets` | Contratos, rotas e repositórios |
| `backend/src/ai` | Provedores, schema, retry, fila e circuit breaker |
| `backend/src/revisao` | Aprovação, edição, descarte e métricas |
| `backend/src/db` | PostgreSQL e migrations |

## Provedores de IA

O projeto usa uma interface comum para os provedores:

- `MockProvider`: padrão local, previsível e sem custo de API;
- `GeminiProvider`: integração real preparada para uso futuro;
- outro provedor pago pode ser adicionado implementando a mesma interface.

## Revisão humana

A IA gera uma sugestão, não uma resposta final. O atendente pode:

- aprovar a sugestão;
- editar o texto antes de finalizar;
- descartar a sugestão e encaminhar o ticket para tratamento manual.

O projeto ainda não envia mensagens por e-mail, WhatsApp ou outros canais externos.

## Roadmap conhecido

- Publicar uma versão funcional online.
- Adotar Gemini ou outro provedor pago como opção principal.
- Permitir que o operador escreva diretamente no chat.
- Permitir que o operador solicite uma resposta assistida pela IA dentro do chat.
- Adicionar autenticação, autorização e controle de acesso.
