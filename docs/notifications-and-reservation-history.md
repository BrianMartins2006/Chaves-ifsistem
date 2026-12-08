# Avisos de devolução e organização das reservas

## Regras acordadas

- Avisar o responsável e a secretaria 15 minutos antes do fim da reserva com
  chave ainda retirada. No instante do vencimento, o aviso passa a atraso.
- O aviso permanece enquanto não houver devolução registrada, mesmo que a
  reserva já esteja no histórico. Devolução registrada remove o aviso na
  atualização seguinte. Não altera a situação física da chave automaticamente.
- Aprovações somente antes do início solicitado. No início, pedidos pendentes
  passam a aparecer como Prazo encerrado no histórico e não podem ser aprovados.
- Nenhuma reserva ou movimentação é apagada. EXPIRED é uma situação calculada
  para apresentação de pedidos pendentes vencidos; não há rotina de exclusão.

## API e visibilidade

`GET /api/notifications`: autenticado. Aluno/Professor recebem somente avisos
próprios. Servidor/Administrador recebem os de todos os responsáveis. A API usa
Clock do servidor; o fuso de apresentação é America/Sao_Paulo. O retorno contém
id estável da movimentação, tipo RETURN_SOON/OVERDUE, sala, reserva, responsável
com nome e prazo de devolução. Não contém credenciais ou dados de outros usuários
para perfis não operadores.

`GET /api/reservations?view=...&roomId=...&page=0&size=10`:

| view | Conteúdo |
| --- | --- |
| PENDING | Pendentes cujo início ainda não chegou |
| UPCOMING | Aprovadas com início futuro |
| CURRENT | Aprovadas em andamento: início <= agora < fim |
| HISTORY | Encerradas, rejeitadas, canceladas e pendentes com prazo encerrado |
| ACTIVE | União de PENDING, UPCOMING e CURRENT |

Filtragem, autorização e paginação são feitas no backend. Histórico vem do mais
recente para o mais antigo; demais listas seguem ordem de início. O contrato
anterior sem `view` continua disponível para compatibilidade. Aprovar um pedido
vencido retorna 409, mesmo se chamado diretamente pela API.

Na interface, operadores começam em Aguardando aprovação e demais usuários em
Todas ativas. Existem abas por período e filtro de sala. No controle de chaves,
a seleção de retirada busca apenas reservas aprovadas em andamento; há ação de
atualizar a lista. Novas solicitações no formulário começam com horário futuro,
permitindo avaliação antes da reserva.

## Operação

Os avisos são dentro da aplicação, consultados a cada 30 segundos enquanto a
página está aberta e ao retornar para ela. A lista de reservas aberta também é
atualizada a cada 30 segundos. Não envia e-mail, WhatsApp, push nem avisa com o
navegador fechado. Não existe um agendador que precise manter a Render acordada.
Os avisos são derivados das movimentações persistidas e reaparecem após reinício.

Configuração opcional: KEY_RETURN_REMINDER=PT15M (duração ISO-8601). Não exige
serviço externo. Histórico preservado sem prazo de exclusão automática.

## Validação

60 testes de backend passaram, incluindo limite exato de 15 minutos, atraso no
vencimento, remoção após devolução, privacidade entre responsáveis, aprovação
expirada e classificação das reservas. Os testes de prazo usam relógio fixo,
sem depender da hora da máquina. Frontend: build, testes unitários e Playwright
com auth/API simulados passaram, incluindo aviso de atraso, aba Histórico e
filtro enviado ao servidor. Nenhuma base ou conta de produção foi alterada.

## Cartões de retirada: reservas de hoje

O controle de chaves consulta `view=TODAY`, com intervalo do dia civil no fuso
America/Sao_Paulo. Mostra reservas previstas para hoje, inclusive futuras,
pendentes e encerradas, com situação e horário nos cartões. Não filtra pela data
de criação do pedido. A retirada continua permitida apenas para aprovadas em
andamento e com chave disponível. Atualização automática a cada 30 segundos e
botão manual; a seleção é preservada se a reserva continuar aprovada na página.

Validação: 63 testes backend passaram. O novo teste verifica fronteiras do dia
em São Paulo e restrição por responsável. O navegador com API simulada confirmou
que futuras e pendentes aparecem desabilitadas e a retirada só é enviada após
selecionar e confirmar uma reserva vigente.
