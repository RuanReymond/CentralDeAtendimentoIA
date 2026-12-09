import type { Categoria, Prioridade } from "../tickets/ticket.types";

export interface ExemploTreinamento {
  numero: number;
  assunto: string;
  categoria: Categoria;
  prioridade: Prioridade;
  mensagem: string;
}

/** Exemplos validados, normalizados para o contrato da IA. A respostaSugerida não vem no arquivo original. */
export const EXEMPLOS_TREINAMENTO: readonly ExemploTreinamento[] = [
  { numero: 1, assunto: "Cobrança duplicada", categoria: "financeiro", prioridade: "alta", mensagem: "Meu cartão foi cobrado duas vezes pela mesma compra. Podem verificar e realizar o estorno?" },
  { numero: 2, assunto: "Pagamento não identificado", categoria: "financeiro", prioridade: "alta", mensagem: "Paguei o boleto ontem, mas o pagamento ainda não foi reconhecido no sistema." },
  { numero: 3, assunto: "Solicitação de reembolso", categoria: "financeiro", prioridade: "media", mensagem: "Gostaria de solicitar o reembolso referente ao pedido 45872." },
  { numero: 4, assunto: "Reembolso atrasado", categoria: "financeiro", prioridade: "alta", mensagem: "Meu reembolso foi aprovado, mas ainda não recebi o valor." },
  { numero: 5, assunto: "Fatura com valor incorreto", categoria: "financeiro", prioridade: "alta", mensagem: "Minha fatura veio com um valor diferente do contratado. Podem verificar?" },
  { numero: 6, assunto: "Segunda via de boleto", categoria: "financeiro", prioridade: "baixa", mensagem: "Preciso da segunda via do boleto deste mês." },
  { numero: 7, assunto: "Alteração da forma de pagamento", categoria: "financeiro", prioridade: "baixa", mensagem: "Gostaria de trocar o cartão cadastrado para os próximos pagamentos." },
  { numero: 8, assunto: "Pagamento recusado", categoria: "financeiro", prioridade: "alta", mensagem: "Estou tentando realizar o pagamento, mas a transação está sendo recusada." },
  { numero: 9, assunto: "Cobrança após cancelamento", categoria: "financeiro", prioridade: "alta", mensagem: "Cancelei o serviço, mas recebi uma nova cobrança. Solicito a análise." },
  { numero: 10, assunto: "Nota fiscal não recebida", categoria: "financeiro", prioridade: "media", mensagem: "Ainda não recebi a nota fiscal referente à minha compra." },
  { numero: 11, assunto: "Diferença de preço", categoria: "financeiro", prioridade: "media", mensagem: "O valor cobrado no cartão foi diferente do preço apresentado no momento da compra." },
  { numero: 12, assunto: "Contestação de cobrança", categoria: "financeiro", prioridade: "alta", mensagem: "Não reconheço esta cobrança na minha conta. Podem verificar a origem?" },
  { numero: 13, assunto: "Erro no cálculo de desconto", categoria: "financeiro", prioridade: "media", mensagem: "O cupom foi aplicado, mas o desconto não foi calculado corretamente." },
  { numero: 14, assunto: "Parcelamento da compra", categoria: "financeiro", prioridade: "baixa", mensagem: "Gostaria de saber se é possível parcelar esta compra em mais vezes." },
  { numero: 15, assunto: "Acesso bloqueado", categoria: "suporte_tecnico", prioridade: "alta", mensagem: "Minha conta foi bloqueada e não consigo acessar o sistema." },
  { numero: 16, assunto: "Redefinição de senha", categoria: "suporte_tecnico", prioridade: "media", mensagem: "Esqueci minha senha e não estou recebendo o link para redefini-la." },
  { numero: 17, assunto: "Erro ao fazer login", categoria: "suporte_tecnico", prioridade: "alta", mensagem: "Mesmo usando a senha correta, aparece uma mensagem de erro ao tentar entrar." },
  { numero: 18, assunto: "Aplicativo não abre", categoria: "suporte_tecnico", prioridade: "alta", mensagem: "O aplicativo fecha sozinho assim que tento abri-lo." },
  { numero: 19, assunto: "Sistema fora do ar", categoria: "suporte_tecnico", prioridade: "urgente", mensagem: "O sistema está indisponível para toda a equipe e não conseguimos trabalhar." },
  { numero: 20, assunto: "Página carregando lentamente", categoria: "suporte_tecnico", prioridade: "media", mensagem: "As páginas estão demorando muito para carregar desde hoje cedo." },
  { numero: 21, assunto: "Erro ao enviar arquivo", categoria: "suporte_tecnico", prioridade: "media", mensagem: "Não consigo anexar o arquivo solicitado. O sistema apresenta erro no envio." },
  { numero: 22, assunto: "Falha na integração", categoria: "suporte_tecnico", prioridade: "alta", mensagem: "A integração com o sistema externo parou de sincronizar os dados." },
  { numero: 23, assunto: "Relatório não gera", categoria: "suporte_tecnico", prioridade: "media", mensagem: "Estou tentando gerar um relatório, mas a tela fica carregando indefinidamente." },
  { numero: 24, assunto: "Dados não atualizados", categoria: "suporte_tecnico", prioridade: "media", mensagem: "Atualizei minhas informações, porém os dados antigos continuam aparecendo." },
  { numero: 25, assunto: "Problema no aplicativo móvel", categoria: "suporte_tecnico", prioridade: "media", mensagem: "A versão para celular não permite concluir o cadastro." },
  { numero: 26, assunto: "Erro ao finalizar pedido", categoria: "suporte_tecnico", prioridade: "alta", mensagem: "O pedido está pronto, mas não consigo concluir a compra por causa de um erro." },
  { numero: 27, assunto: "Notificações não recebidas", categoria: "suporte_tecnico", prioridade: "baixa", mensagem: "Parei de receber notificações sobre atualizações da minha conta." },
  { numero: 28, assunto: "Solicitação de acesso", categoria: "suporte_tecnico", prioridade: "media", mensagem: "Preciso que um novo usuário seja adicionado ao sistema da empresa." },
  { numero: 29, assunto: "Dúvida sobre funcionalidade", categoria: "suporte_tecnico", prioridade: "baixa", mensagem: "Podem explicar como faço para exportar os dados em formato Excel?" },
  { numero: 30, assunto: "Sistema apresentando mensagem de erro", categoria: "suporte_tecnico", prioridade: "alta", mensagem: "Ao acessar o menu principal aparece o código de erro 500." },
  { numero: 31, assunto: "Solicitação de orçamento", categoria: "comercial", prioridade: "media", mensagem: "Gostaria de receber um orçamento para contratar o serviço para 20 usuários." },
  { numero: 32, assunto: "Informações sobre planos", categoria: "comercial", prioridade: "baixa", mensagem: "Podem enviar informações sobre os planos disponíveis e seus respectivos valores?" },
  { numero: 33, assunto: "Interesse em contratar o serviço", categoria: "comercial", prioridade: "media", mensagem: "Tenho interesse em contratar a solução para minha empresa. Como funciona o processo?" },
  { numero: 34, assunto: "Pedido de demonstração", categoria: "comercial", prioridade: "baixa", mensagem: "Gostaria de agendar uma demonstração do produto." },
  { numero: 35, assunto: "Condições para clientes empresariais", categoria: "comercial", prioridade: "media", mensagem: "Vocês oferecem condições especiais para contratos empresariais?" },
  { numero: 36, assunto: "Negociação de contrato", categoria: "comercial", prioridade: "alta", mensagem: "Estamos avaliando fornecedores e gostaríamos de negociar as condições comerciais." },
  { numero: 37, assunto: "Solicitação de proposta formal", categoria: "comercial", prioridade: "media", mensagem: "Preciso de uma proposta formal para apresentar ao setor de compras." },
  { numero: 38, assunto: "Consulta sobre disponibilidade", categoria: "comercial", prioridade: "baixa", mensagem: "Gostaria de saber se o produto está disponível para contratação imediata." },
  { numero: 39, assunto: "Upgrade de plano", categoria: "comercial", prioridade: "media", mensagem: "Quero fazer upgrade do meu plano atual. Podem informar os valores?" },
  { numero: 40, assunto: "Renovação de contrato", categoria: "comercial", prioridade: "media", mensagem: "Nosso contrato está próximo do vencimento. Podem enviar as opções de renovação?" },
  { numero: 41, assunto: "Pedido atrasado", categoria: "entrega", prioridade: "alta", mensagem: "Meu pedido deveria ter sido entregue ontem, mas ainda não chegou." },
  { numero: 42, assunto: "Código de rastreamento", categoria: "entrega", prioridade: "baixa", mensagem: "Podem me enviar o código de rastreamento do meu pedido?" },
  { numero: 43, assunto: "Pedido não recebido", categoria: "entrega", prioridade: "alta", mensagem: "O sistema informa que o pedido foi entregue, mas não recebi a encomenda." },
  { numero: 44, assunto: "Produto enviado incorretamente", categoria: "entrega", prioridade: "alta", mensagem: "Recebi um produto diferente daquele que comprei. Como posso solicitar a correção?" },
  { numero: 45, assunto: "Produto danificado no transporte", categoria: "entrega", prioridade: "alta", mensagem: "O produto chegou danificado e a embalagem estava bastante amassada." },
  { numero: 46, assunto: "Alteração do endereço de entrega", categoria: "entrega", prioridade: "alta", mensagem: "Preciso alterar o endereço de entrega antes que o pedido seja despachado." },
  { numero: 47, assunto: "Pedido dividido em partes", categoria: "entrega", prioridade: "media", mensagem: "Recebi apenas parte do pedido. Gostaria de saber quando os demais itens serão entregues." },
  { numero: 48, assunto: "Prazo de entrega", categoria: "entrega", prioridade: "baixa", mensagem: "Qual é o prazo estimado de entrega para o meu endereço?" },
  { numero: 49, assunto: "Reclamação sobre atendimento", categoria: "outros", prioridade: "media", mensagem: "Estou aguardando uma resposta há vários dias e não tive retorno da equipe." },
  { numero: 50, assunto: "Sugestão de melhoria", categoria: "outros", prioridade: "baixa", mensagem: "Gostaria de sugerir a criação de uma opção para acompanhar todas as solicitações em um único lugar." },
];
