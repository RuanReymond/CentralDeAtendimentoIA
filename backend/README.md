# Backend — Central de Atendimento com IA

API em Node.js + TypeScript + Express. Na etapa atual (8/10) ela recebe tickets, guarda tudo no PostgreSQL,
classifica cada mensagem com um **provedor de IA simulado** ou com **Gemini**, valida a resposta e
**continua funcionando quando a IA cai**: tenta de novo com espera crescente, para de insistir com um circuit
breaker e deixa os tickets numa fila que é processada sozinha quando a IA volta.

## Requisitos
- Node.js 20 ou superior
- Um PostgreSQL: Docker (`docker compose up -d` na raiz) ou um banco gratuito na nuvem (ex.: Neon), com a URL em `DATABASE_URL`

## Como rodar
```bash
cd backend
npm install
cp .env.example .env      # Windows (PowerShell): Copy-Item .env.example .env
npm run db:migrate        # cria/atualiza as tabelas (rode de novo sempre que houver migração nova)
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
| GET | `/ia/status` | situação da IA: estado do circuit breaker e quantos tickets esperam na fila |
| POST | `/ia/simulacao/queda` | **só com a IA simulada.** Derruba a IA por um tempo. Corpo: `{ "segundos": 30 }` (1 a 600), opcional `"tipo": "indisponivel"` ou `"timeout"` |
| DELETE | `/ia/simulacao/queda` | **só com a IA simulada.** Restaura a IA |

Erros seguem o formato `{ "erro": "codigo", ... }`: `dados_invalidos` e `json_invalido` (400),
`ticket_nao_encontrado` (404), `banco_indisponivel` (503) e `erro_interno` (500).

Campos do ticket: `id`, `mensagem`, `categoria`, `prioridade`, `assunto`, `respostaSugerida`, `status`, `criadoEm` e, sobre a IA:
`tentativasIa` (chamadas feitas no total), `erroIa` (por que falhou ou por que espera), `respostaBrutaIa` (última resposta
recebida, só guardada quando falha), `tentativasFila` (quantas vezes entrou na fila) e `proximaTentativaEm` (quando a fila tenta de novo).

## Como um ticket é processado
1. `POST /tickets` salva o ticket com status `recebido` e **responde na hora** ao cliente.
2. Em segundo plano, o backend pede à IA a classificação, passando pelo **circuit breaker**.
3. **A IA responde:** limpa o texto, normaliza os valores e valida com o Zod. Se for inválida, pede de novo (até
   `IA_MAX_RETENTATIVAS` vezes, sem espera) mostrando à IA o que veio e o que estava errado. Se continuar inválida, o
   ticket vai para `classificacao_manual` com o motivo e a resposta bruta guardados.
4. **A IA não responde** (timeout ou API fora do ar): tenta de novo na hora, `IA_RETENTATIVAS_REDE` vezes, com **espera
   crescente** (500 ms, 1 s, 2 s... com um pouco de sorteio). Se continuar sem resposta, o ticket vai para a **fila**
   com status `aguardando_ia`.
5. **Circuit breaker aberto:** a IA nem é chamada (falha na hora, sem esperar timeout) e o ticket vai direto para a fila.
6. **A fila** roda em segundo plano, a cada `IA_FILA_INTERVALO_MS`. Quando o circuito aceita uma chamada de teste, o
   primeiro ticket serve de teste: se der certo, o circuito fecha e os demais são processados; se falhar, o circuito
   reabre e a fila espera.
7. **Quando um humano assume:** se o ticket falhar `IA_FILA_MAX_TENTATIVAS` vezes na fila, ou esperar mais que
   `IA_FILA_IDADE_MAX_MS`, ele vai para `classificacao_manual`. O cliente nunca espera para sempre.
8. **Recuperação:** tickets esquecidos em `recebido` (o servidor caiu no meio, ou o banco falhou ao gravar) são
   retomados pela fila depois de `IA_RECUPERAR_APOS_MS`.

### Circuit breaker
```
FECHADO --(N falhas de comunicação seguidas)--> ABERTO --(passou o tempo de espera)--> MEIO ABERTO
   ^                                              ^                                         |
   |                                              +-------(a chamada de teste falhou)--------+
   +---------------------------(a chamada de teste deu certo)--------------------------------+
```
Só falhas de comunicação contam. Uma resposta com conteúdo inválido prova que a IA está no ar, então não abre o circuito.

## Provedores de IA
O provedor é escolhido por `IA_PROVIDER`: `mock` (padrão) ou `gemini`.

### Provedor de IA simulado
No modo `mock`, ele classifica por palavras-chave e imita os problemas de uma IA de verdade.
O modo vem de `IA_MOCK_MODO` no `.env`:

| Modo | O que simula | Resultado |
|---|---|---|
| `normal` | resposta correta | classificado |
| `markdown`, `texto_extra` | JSON dentro de um bloco ` ```json ` ou com texto em volta | consertado pela limpeza, classificado |
| `valores_formatados` | `"FINANCEIRO"`, `"Média"` | consertado pela normalização, classificado |
| `json_quebrado`, `campo_faltando`, `categoria_inventada`, `prioridade_invalida`, `resposta_vazia` | resposta inválida | 3 chamadas, depois `classificacao_manual` |
| `timeout` | IA que não responde | retentativas com espera crescente, depois fila |
| `indisponivel` | erro 503 do provedor | retentativas com espera crescente, depois fila |
| `instavel` | falha de forma aleatória em ~30% das chamadas | mistura de resultados |

**Falha sob demanda, pelo chat:** escreva `[falha:nome_do_modo]` na mensagem e só aquele ticket usa o modo escolhido.
Com um número, a IA erra só nas primeiras chamadas: `Meu pedido atrasou [falha:json_quebrado:1]`.

**Queda da IA (para ver o circuit breaker e a fila):** use os botões "Simular queda da IA" e "Restaurar IA" no painel,
ou as rotas `/ia/simulacao/queda`. Enquanto durar a queda, TODAS as chamadas falham, qualquer que seja a mensagem.

### Gemini real
`GeminiProvider` implementa exatamente `AiProvider`, usando `@google/genai`. Não há mudança no frontend, banco,
validação, retry, circuit breaker ou fila.

Para testar numa conta com cota gratuita:

1. Criar chave no Google AI Studio, sem colar o valor em Git ou chat.
2. No `.env` **local** do backend, definir `GEMINI_API_KEY`, `GEMINI_MODEL` e `IA_PROVIDER=gemini`.
   Modelo recomendado para teste, quando disponível na conta: `gemini-3.5-flash-lite`.
3. Rodar `npm test`, `npm run typecheck`, `npm run db:migrate` e `npm run dev`.
4. Enviar mensagens fictícias pelo chat e conferir `aguardando_revisao`, `classificacao_manual`, `aguardando_ia`,
   `erroIa`, `respostaBrutaIa`, `tentativasIa`, `tentativasFila` e `GET /ia/status`.
5. Voltar para `IA_PROVIDER=mock` e apagar a chave local se não for mais usá-la; nunca copiar a chave para o frontend.

O provedor pede JSON estruturado com `categoria`, `prioridade`, `assunto`, `respostaSugerida`; categorias e prioridades
vêm dos contratos já existentes. O backend remove markdown/texto em volta se possível, normaliza valores seguros,
valida com Zod e reenvia resposta + erro em até 2 retentativas. Resposta inválida persistente vai para
`classificacao_manual`. Timeout, rede, quota/429, erro 5xx e indisponibilidade seguem `aguardando_ia`, backoff,
circuit breaker e fila; **não há fallback silencioso para o mock**. Mensagem do cliente e resposta anterior são tratadas
como dado não confiável; nenhuma instrução dentro delas substitui as regras do sistema. `AbortSignal` é repassado ao
SDK. Erros são convertidos em `ErroProvedor`, preservando `status` quando disponível; a chave não deve aparecer em
mensagens de erro ou logs.

O plano Gemini gratuito, disponibilidade e modelos mudam; confirme no Google AI Studio. Dados em contas gratuitas
podem ser usados para melhorar produtos Google conforme os termos vigentes; use apenas dados permitidos. A categoria
encaminha ao `departamentos.codigo`; não há envio externo por e-mail/Slack/ticket externo nesta etapa.

## Variáveis de ambiente da IA
| Variável | Padrão | O que controla |
|---|---|---|
| `IA_PROVIDER` | `mock` | qual provedor usar: `mock` ou `gemini` |
| `GEMINI_API_KEY` | — | chave Gemini; somente `.env` local/secret store; nunca frontend ou repositório |
| `GEMINI_MODEL` | — | nome do modelo Gemini; ex. `gemini-3.5-flash-lite`, se disponível com cota gratuita |
| `IA_MOCK_MODO` | `normal` | comportamento da IA simulada |
| `IA_MOCK_LATENCIA_MS` | `300` | demora da IA simulada |
| `IA_TIMEOUT_MS` | `8000` | tempo máximo esperando a IA em cada chamada |
| `IA_MAX_RETENTATIVAS` | `2` | pedidos extras quando a resposta vem inválida |
| `IA_RETENTATIVAS_REDE` | `2` | tentativas extras na hora quando a IA não responde |
| `IA_ESPERA_BASE_MS` | `500` | 1ª espera entre essas tentativas (dobra a cada uma) |
| `IA_CB_LIMITE_FALHAS` | `5` | falhas seguidas que abrem o circuit breaker |
| `IA_CB_ESPERA_MS` | `30000` | tempo com o circuito aberto antes da chamada de teste |
| `IA_FILA_INTERVALO_MS` | `2000` | de quanto em quanto tempo a fila procura tickets prontos |
| `IA_FILA_ESPERA_BASE_MS` / `IA_FILA_ESPERA_MAX_MS` | `5000` / `60000` | espera de um ticket na fila (dobra a cada volta, até o teto) |
| `IA_FILA_MAX_TENTATIVAS` | `8` | vezes que um ticket pode voltar para a fila |
| `IA_FILA_IDADE_MAX_MS` | `600000` | quanto um ticket pode esperar no total (10 min) |
| `IA_RECUPERAR_APOS_MS` | `60000` | quando um ticket parado em `recebido` é retomado |

## Contrato de dados
| Campo | Valores permitidos |
|---|---|
| categoria | `financeiro`, `suporte_tecnico`, `comercial`, `entrega`, `outros` |
| prioridade | `urgente`, `alta`, `media`, `baixa` |
| status | `recebido`, `aguardando_ia`, `aguardando_revisao`, `classificacao_manual`, `respondido` |

O mesmo contrato vale em três lugares: constantes em `tickets/ticket.types.ts`, schema Zod da IA em
`ai/ai.schema.ts` e restrições do banco em `db/migrations/001_inicial.sql`.

### Comparação verificada: mock × Gemini (2026-12-07)
Teste local com **mensagens fictícias**, mesmo conjunto de 9 cenários, `maxRetentativas=2`, `retentativasRede=0`,
timeout 30 s. Modelo Gemini `gemini-3.5-flash-lite`. Não é benchmark estatístico.

- **Contrato:** mock 9/9 e Gemini 9/9 válidos; Gemini usou 1 chamada nos cenários desta amostra.
- **Categoria:** concordância com mock em 8/9. Em `Vocês têm vaga de estágio?`, mock usou `outros`, Gemini `comercial`.
- **Prioridade:** não exige igualdade com mock; contrato válido e adequação semântica exigem revisão humana.
- **Assunto / resposta:** Gemini tendeu a resumos e respostas mais completas; ainda é preciso verificar verdade,
  promessa, privacidade, tom e informação faltante. Nada é enviado ao cliente sem revisão.
- **Latência observada:** aproximadamente 1–10,4 s por ticket nesta execução, variando por cenário; não mede produção.
- **Cenários já verificados no mock + testes controlados:** `json_quebrado`, `campo_faltando`, `categoria_inventada`,
  `prioridade_invalida`, `resposta_vazia`, `markdown`, `texto_extra`, `valores_formatados`, `timeout`, `indisponivel`,
  circuit breaker e fila. `markdown`, `texto_extra`, `valores_formatados` são aceitos sem nova chamada;
  invalidação persistente usa 3 chamadas; falha de comunicação segue fila. Este teste real não precisou gerar
  resposta inválida do Gemini; injeção inválida no `GeminiProvider` está coberta em teste unitário.

## Limitações conhecidas
- **Uma instância só.** O controle de "ticket em processamento" e o estado do circuit breaker ficam na memória do
  processo. Com várias instâncias seria preciso travar os tickets no banco e compartilhar o estado do circuito.
- **O estado do circuit breaker não sobrevive a reinícios** (volta a "fechado"); a fila, sim, porque fica no banco.

## Estrutura
```
src/
├── server.ts                    sobe o servidor (banco, provedor de IA, serviço de IA e fila)
├── app.ts                       monta o Express (usado também nos testes)
├── config.ts                    variáveis de ambiente
├── ai/
│   ├── ai.provider.ts           interface que toda IA implementa
│   ├── ai.schema.ts             contrato Zod do JSON da IA
│   ├── mock.provider.ts         IA simulada: modos de falha e queda simulada
│   ├── gemini.provider.ts       IA real Gemini com saída estruturada
│   ├── provider.factory.ts      escolhe o provedor pela configuração
│   ├── validar-resposta.ts      limpeza do texto, normalização e validação
│   ├── espera.ts                espera crescente (backoff exponencial com sorteio)
│   ├── circuit-breaker.ts       circuito: fechado, aberto, meio aberto
│   ├── classificador.ts         chama a IA: timeout, retentativas e circuit breaker
│   ├── classificar-ticket.ts    decide o destino do ticket: classificado, manual ou fila
│   ├── fila-classificacao.ts    processa em segundo plano os tickets que esperam a IA
│   ├── servico-ia.ts            junta tudo (circuit breaker, classificação, fila, status)
│   └── ia.routes.ts             rotas /ia (status e simulação de queda)
├── db/
│   ├── pool.ts, migrar.ts       conexão e migrações
│   ├── migrations/              001_inicial, 002_resposta_bruta_ia, 003_fila_ia
│   └── pg-ticket.repository.ts
├── middlewares/error-handler.ts
└── tickets/                     tipos, schema de entrada, repositório em memória, rotas
```