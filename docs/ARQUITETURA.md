# Arquitetura e adaptação para dark kitchen

## Princípio de originalidade

O projeto de referência foi usado apenas para identificar áreas funcionais comuns em sistemas de restaurante, como pedidos, cardápio, cozinha, estoque e entregas. A implementação deste pacote é nova:

- nome e identidade próprios e genéricos;
- código escrito do zero, em outra organização;
- marcas, produtos, clientes e pedidos fictícios criados para demonstração;
- nenhuma imagem, logotipo, texto de interface ou arquivo do projeto de referência;
- nenhuma dependência de nomes internos, tabelas ou rotas daquele projeto.

Conceitos funcionais genéricos, como controlar status de pedido ou baixar estoque, foram redesenhados para a operação descrita abaixo. Isso reduz risco de cópia de expressão protegida, mas não substitui uma análise jurídica nem uma busca de marcas antes de um lançamento comercial.

## O que muda em relação a um restaurante com salão

### Removido

- Mesas e mapa do salão.
- Comandas presenciais.
- Atendimento por garçom.
- Fechamento de conta por mesa.

### Mantido como conceito genérico

- Catálogo de produtos.
- Pedidos e acompanhamento de status.
- Produção por estação da cozinha.
- Estoque com ficha de ingredientes.
- Entregadores e despacho.
- Relatórios operacionais.

### Adicionado para dark kitchen

- Várias marcas virtuais operando na mesma cozinha.
- Pausa independente de cada marca.
- Canal de origem do pedido, sem depender de uma plataforma específica.
- Estoque compartilhado entre marcas.
- Foco em tempo de preparo, expedição e entrega, sem jornada de salão.

## Modelo de dados inicial

- `brands`: marcas virtuais e estado aberto/pausado.
- `products`: itens vendáveis, marca, preço, estação, tempo de preparo, disponibilidade e ingredientes.
- `ingredients`: insumos, unidade, saldo e estoque mínimo.
- `couriers`: entregadores e disponibilidade.
- `orders`: pedido, marca, canal, cliente, bairro, pagamento, itens, valores, status e entregador.

## Fluxo do pedido

```text
recebido -> preparando -> pronto -> em_entrega -> entregue
    |            |           |
    +------------+-----------+-> cancelado
```

Regras principais:

1. Marca pausada não recebe pedido novo.
2. Item indisponível ou de outra marca não entra no pedido.
3. Ao entrar em preparo, os ingredientes são baixados uma única vez.
4. Se faltar insumo, o preparo não começa e a API informa a falta.
5. Pedido pronto só sai para entrega com entregador atribuído.
6. Pedido entregue ou cancelado não volta ao fluxo.

## API inicial

- `GET /api/health`
- `GET /api/state`
- `POST /api/reset`
- `GET /api/orders?status=recebido`
- `POST /api/orders`
- `PATCH /api/orders/:id/status`
- `PATCH /api/brands/:id`
- `PATCH /api/products/:id`
- `POST /api/ingredients/:id/adjust`
- `GET /api/reports/summary`

## Evolução recomendada

1. Criar a interface web consumindo esta API.
2. Trocar o arquivo JSON por um banco relacional com transações.
3. Adicionar usuários, perfis e permissões por função.
4. Registrar histórico de status e movimentações de estoque.
5. Integrar canais de venda e pagamentos por adaptadores separados.
6. Adicionar cálculo de taxa e prazo por área de entrega.
7. Criar notificações para cozinha e expedição em tempo real.
8. Fazer busca de marca, revisão de licenças das dependências futuras e análise jurídica antes da comercialização.
