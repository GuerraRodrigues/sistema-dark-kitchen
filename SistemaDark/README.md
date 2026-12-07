# Painel Dark Kitchen

Sistema original para operação de uma cozinha voltada somente a delivery, com várias marcas virtuais usando a mesma estrutura de produção.

Este pacote contém uma API local em Node.js, regras de negócio testáveis e dados fictícios de demonstração. Ele foi escrito do zero para este projeto: não reutiliza código, marca, imagens, textos, cardápio ou dados do projeto de referência enviado para análise. Apenas conceitos genéricos de gestão de restaurantes foram reorganizados para o modelo dark kitchen.

## O que já funciona

- Marcas virtuais que podem ser abertas ou pausadas.
- Cardápio por marca, com estação de preparo e disponibilidade.
- Pedidos por canal de venda, com cliente, bairro, pagamento, taxa e desconto.
- Fluxo de pedido: recebido, preparando, pronto, em entrega, entregue ou cancelado.
- Baixa de estoque ao iniciar o preparo, usando a ficha de ingredientes de cada produto.
- Alerta de insumos abaixo do estoque mínimo.
- Entregadores e exigência de atribuição antes do despacho.
- Relatórios de faturamento, ticket médio, vendas por marca/canal e produtos mais vendidos.
- Persistência local em `data/state.json`, criada na primeira alteração.

## Como rodar

Pré-requisito: Node.js 20 ou mais recente. Não há dependências externas para instalar.

```bash
npm start
```

Depois, teste:

```bash
curl http://localhost:3333/api/health
curl http://localhost:3333/api/state
curl http://localhost:3333/api/reports/summary
```

Para criar um pedido de exemplo:

```bash
curl -X POST http://localhost:3333/api/orders \
  -H "content-type: application/json" \
  -d '{
    "brandId": "marca-brasa",
    "channel": "WhatsApp",
    "customer": "Cliente Teste",
    "neighborhood": "Centro",
    "payment": "Pix",
    "deliveryFee": 5.9,
    "items": [{ "productId": "prod-bowl-frango", "quantity": 1 }]
  }'
```

Para avançar o pedido:

```bash
curl -X PATCH http://localhost:3333/api/orders/ped-1007/status \
  -H "content-type: application/json" \
  -d '{ "status": "preparando" }'
```

## Testes

```bash
npm test
```

Os testes cobrem total do pedido, transições de status, baixa única de estoque, validações de marca/cardápio, métricas e o fluxo básico da API.

## Estrutura

```text
.
├── server.mjs          # API HTTP local, sem framework
├── src/
│   ├── data.js         # Dados fictícios de demonstração
│   └── domain.js       # Regras de negócio puras
├── tests/
│   ├── api.test.mjs
│   └── domain.test.mjs
├── .github/workflows/
│   └── test.yml        # Testes automáticos no GitHub Actions
├── Dockerfile          # Imagem para hospedagem da API
└── docs/
    ├── ARQUITETURA.md  # Adaptação, modelo de dados e próximos passos
    └── GITHUB-E-DEPLOY.md
```

## GitHub e publicação online

O GitHub guarda o código, mas não executa esta API. Para publicar o repositório e conectar a API a uma hospedagem Node.js ou Docker, siga [docs/GITHUB-E-DEPLOY.md](docs/GITHUB-E-DEPLOY.md).

## Limites desta primeira versão

Esta é uma base funcional local, não um sistema pronto para produção. Antes de usar com clientes reais, ainda é necessário adicionar autenticação e permissões, banco de dados transacional, validação de endereço, integração com meios de pagamento e canais de venda, registro de auditoria, backups e uma interface web conectada a esta API.

Não coloque senhas, chaves ou dados pessoais reais nos arquivos de demonstração.
