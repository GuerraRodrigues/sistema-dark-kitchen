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

## Arquitetura atual

```text
Cliente HTTP / painel futuro
        |
        | Bearer token ou cookie HttpOnly
        v
server.mjs (API HTTP Node.js)
        |
        +-- src/auth.js ............ scrypt, sessões opacas, cookies, perfis
        +-- src/domain.js .......... regras puras de pedido/estoque/relatórios
        +-- src/postgres-repository.js
        |       |
        |       v
        |   PostgreSQL (transações, sequência de pedidos, migrações)
        |
        +-- src/memory-repository.js (somente testes automatizados)
```

O servidor real exige `DATABASE_URL`. Não há fallback para arquivo JSON: se o banco não estiver configurado, a inicialização falha de forma explícita.

## Modelo de dados PostgreSQL

Migrações ficam em `migrations/` e são registradas em `schema_migrations`. A migração inicial cria:

- `users`: nome, e-mail único, hash scrypt da senha, perfil e ativo/inativo.
- `sessions`: hash SHA-256 do token opaco, usuário, expiração e revogação.
- `brands`: marcas virtuais e estado aberto/pausado.
- `ingredients`: insumos, unidade, saldo e estoque mínimo.
- `products`: itens vendáveis, marca, preço, estação, tempo de preparo e disponibilidade.
- `product_ingredients`: ficha técnica produto-insumo.
- `couriers`: entregadores e disponibilidade.
- `orders`: pedido, número/código, marca, canal, cliente, bairro, pagamento, valores, status, entregador e flag de baixa de estoque.
- `order_items`: itens com snapshot de nome, estação e preço.
- `order_number_seq`: sequência PostgreSQL para números de pedido sem colisão entre instâncias.

Valores monetários usam `numeric(12,2)` e quantidades de estoque/ficha usam `numeric(12,3)`. A API converte esses campos para números JSON, preservando o formato de estado anterior sempre que viável.

## Autenticação e autorização

- Senhas são gravadas com scrypt, salt aleatório e parâmetros embutidos no hash.
- O login retorna um token opaco e também define cookie `dk_session` com `HttpOnly` e `SameSite=Lax`.
- Somente o hash SHA-256 do token é gravado em `sessions`.
- Sessões expiram conforme `SESSION_TTL_HOURS` e podem ser revogadas no logout.
- Erros de login são genéricos e há limite básico de tentativas por IP+e-mail em memória.
- O primeiro admin é criado por `ADMIN_EMAIL`/`ADMIN_PASSWORD` somente se ainda não existir; não há senha padrão.
- Perfis:
  - `viewer`: somente leitura.
  - `operator`: pedidos e estoque.
  - `admin`: marcas, produtos, usuários e reset de demonstração habilitado.
- CORS só é liberado para origens listadas em `CORS_ORIGINS`.
- Mutações autenticadas por cookie com `Origin` externa não permitida são bloqueadas.

Ainda não há recuperação de senha, troca de senha, edição/desativação de usuários, segundo fator ou auditoria detalhada.

## Seed e reset

O seed fictício de `src/data.js` é inserido apenas quando `brands` está vazia e `SEED_DEMO` não está desativado. Reiniciar o servidor não apaga dados.

`POST /api/reset` exige `admin` e, em produção, fica desativado salvo `ALLOW_DEMO_RESET=true`. Ele apaga somente dados operacionais e restaura a demonstração; usuários e sessões permanecem.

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
7. Criação de pedido, mudança de status com baixa de estoque e ajuste de insumo usam transações PostgreSQL.
8. Linhas críticas são bloqueadas com `FOR UPDATE` para reduzir corrida entre requisições simultâneas.

## API atual

Públicas:

- `GET /api/health`
- `POST /api/auth/login`

Autenticadas:

- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET /api/state`
- `GET /api/orders?status=recebido`
- `POST /api/orders`
- `PATCH /api/orders/:id/status`
- `POST /api/ingredients/:id/adjust`
- `GET /api/reports/summary`

Somente admin:

- `GET /api/users`
- `POST /api/users`
- `PATCH /api/brands/:id`
- `PATCH /api/products/:id`
- `POST /api/reset` quando habilitado

## Evolução recomendada

1. Criar a interface web consumindo esta API com cookie seguro ou Bearer.
2. Adicionar recuperação/troca de senha e gestão completa de usuários.
3. Registrar histórico de status, movimentações de estoque e auditoria por usuário.
4. Integrar canal próprio/WhatsApp e outros canais por adaptadores separados.
5. Integrar pagamentos, cálculo de taxa/prazo e validação de endereço.
6. Adicionar notificações em tempo real para cozinha e expedição.
7. Configurar backups automáticos, restauração testada, monitoramento e alertas.
8. Fazer busca de marca, revisão de licenças das dependências e análise jurídica antes da comercialização.
