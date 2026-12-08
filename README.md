# Painel Dark Kitchen

Sistema original para operação de uma cozinha voltada somente a delivery, com várias marcas virtuais usando a mesma estrutura de produção.

Este pacote contém um backend Node.js com PostgreSQL, login com perfis de acesso, regras de negócio testáveis e dados fictícios de demonstração. Ele foi escrito do zero para este projeto: não reutiliza código, marca, imagens, textos, cardápio ou dados do projeto de referência enviado para análise. Apenas conceitos genéricos de gestão de restaurantes foram reorganizados para o modelo dark kitchen.

## O que já funciona

- PostgreSQL como banco principal, com migrações versionadas em `migrations/`.
- Login com senha protegida por scrypt com salt.
- Sessões opacas revogáveis; o banco guarda somente o hash do token.
- Perfis `admin`, `operator` e `viewer`.
- Marcas virtuais que podem ser abertas ou pausadas.
- Cardápio por marca, com estação de preparo e disponibilidade.
- Pedidos por canal de venda, com cliente, bairro, pagamento, taxa e desconto.
- Fluxo de pedido: recebido, preparando, pronto, em entrega, entregue ou cancelado.
- Baixa transacional de estoque ao iniciar o preparo, uma única vez.
- Alerta de insumos abaixo do estoque mínimo.
- Entregadores e exigência de atribuição antes do despacho.
- Relatórios de faturamento, ticket médio, vendas por marca/canal e produtos mais vendidos.
- Seed fictício idempotente quando as tabelas operacionais estão vazias.

## Como rodar com Docker Compose

Pré-requisitos: Docker com Compose.

```bash
cp .env.example .env
# Edite .env e troque POSTGRES_PASSWORD, ADMIN_EMAIL e ADMIN_PASSWORD.
docker compose up --build
```

Depois, teste:

```bash
curl http://localhost:3333/api/health
```

Faça login e guarde o token retornado:

```bash
curl -X POST http://localhost:3333/api/auth/login \
  -H "content-type: application/json" \
  -d '{"email":"admin@example.com","password":"SUA_SENHA"}'
```

Use o token como Bearer nas rotas operacionais:

```bash
curl http://localhost:3333/api/state \
  -H "Authorization: Bearer SEU_TOKEN"

curl http://localhost:3333/api/reports/summary \
  -H "Authorization: Bearer SEU_TOKEN"
```

O login também define o cookie `dk_session` com `HttpOnly` e `SameSite=Lax`. Em produção atrás de HTTPS, defina `COOKIE_SECURE=true`. No Compose local em HTTP, o padrão é `false` para o cookie funcionar no navegador.

Para encerrar sem apagar o banco:

```bash
docker compose down
```

O volume `postgres_data` preserva os dados entre reinicializações. Só use `docker compose down -v` se quiser apagar o banco local.

## Como rodar sem Docker Compose

Pré-requisitos: Node.js 20 ou mais recente e um PostgreSQL acessível.

```bash
npm ci
cp .env.example .env
# Ajuste DATABASE_URL, ADMIN_EMAIL e ADMIN_PASSWORD no ambiente do processo.
export DATABASE_URL="postgres://usuario:senha@localhost:5432/dark_kitchen"
export ADMIN_EMAIL="admin@example.com"
export ADMIN_PASSWORD="uma-senha-com-12-ou-mais-caracteres"
npm run migrate
npm run seed
npm start
```

O servidor também executa as migrações na inicialização. `DATABASE_URL` é obrigatória para rodar o servidor real; não há mais persistência em `data/state.json`.

> O Node.js deste pacote não carrega `.env` automaticamente fora do Docker Compose. Exporte as variáveis no terminal, use o gerenciador de segredos da hospedagem ou rode com `node --env-file=.env server.mjs` em versões compatíveis.

## Primeiro administrador e usuários

Não há senha padrão. Na primeira inicialização, se ainda não existir nenhum usuário, defina:

```bash
ADMIN_NAME=Administrador
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=uma-senha-com-12-ou-mais-caracteres
```

O administrador é criado somente se esse e-mail ainda não existir; reiniciar o servidor não troca a senha. Depois do bootstrap, você pode remover `ADMIN_PASSWORD` do ambiente, desde que já existam usuários no banco.

Um `admin` pode listar e criar usuários:

```bash
curl -X POST http://localhost:3333/api/users \
  -H "Authorization: Bearer SEU_TOKEN" \
  -H "content-type: application/json" \
  -d '{
    "name": "Operador",
    "email": "operador@example.com",
    "password": "senha-do-operador",
    "role": "operator"
  }'
```

Ainda não há endpoints para editar, desativar ou excluir usuários. Faça isso diretamente no banco apenas em emergência, ou implemente essa tela/rota antes de operar com uma equipe maior.

## Perfis de acesso

- `viewer`: somente leitura de estado, pedidos e relatórios.
- `operator`: leitura, criação de pedidos, avanço de status e ajuste de estoque.
- `admin`: tudo do operador, mais abrir/pausar marcas, alterar disponibilidade de produtos, gerenciar usuários e reset de demonstração quando habilitado.

O reset `POST /api/reset` é restrito a `admin`. Em produção ele fica desativado por padrão; só habilite com `ALLOW_DEMO_RESET=true` em ambiente de demonstração, porque ele apaga os dados operacionais e restaura o seed fictício. Usuários e sessões são preservados.

## Criar e avançar pedido

```bash
curl -X POST http://localhost:3333/api/orders \
  -H "Authorization: Bearer SEU_TOKEN" \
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

curl -X PATCH http://localhost:3333/api/orders/ped-1007/status \
  -H "Authorization: Bearer SEU_TOKEN" \
  -H "content-type: application/json" \
  -d '{ "status": "preparando" }'
```

## Variáveis de ambiente

Veja [.env.example](.env.example). As principais são:

- `DATABASE_URL`: conexão PostgreSQL, obrigatória no servidor real.
- `DATABASE_SSL=true`: ativa TLS na conexão com o banco, quando o provedor exigir.
- `PORT`: porta HTTP, padrão `3333`.
- `HOST`: endereço de escuta, padrão `0.0.0.0`.
- `NODE_ENV`: use `production` em produção.
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`: bootstrap do primeiro admin.
- `SEED_DEMO`: `true` insere dados fictícios apenas se as tabelas operacionais estiverem vazias. Em produção real, considere `false` depois de cadastrar dados próprios.
- `ALLOW_DEMO_RESET`: habilita o reset de demonstração para admin.
- `SESSION_TTL_HOURS`: duração da sessão, padrão `12`.
- `COOKIE_SECURE`: `true` atrás de HTTPS.
- `CORS_ORIGINS`: origens permitidas separadas por vírgula; vazio não libera CORS.
- `LOGIN_MAX_ATTEMPTS` e `LOGIN_WINDOW_MINUTES`: proteção básica contra força bruta em memória.

## Testes

```bash
npm test
```

Os testes cobrem domínio, hash de senha, login/logout, autorização por perfil e fluxo básico da API com repositório in-memory.

O teste de integração PostgreSQL só roda com um banco isolado cujo nome contenha `test`:

```bash
TEST_DATABASE_URL="postgres://usuario:senha@localhost:5432/dark_kitchen_test" npm test
```

Sem `TEST_DATABASE_URL`, esse teste é pulado e os demais continuam rodando.

## Estrutura

```text
.
├── server.mjs                    # API HTTP e autenticação
├── migrations/
│   └── 001_initial.sql           # Schema PostgreSQL versionado
├── scripts/
│   ├── migrate.mjs
│   └── seed.mjs
├── src/
│   ├── auth.js                   # Senhas, tokens, cookies e perfis
│   ├── config.js                 # Variáveis de ambiente
│   ├── data.js                   # Seed fictício de demonstração
│   ├── db.js                     # Pool e executor de migrações
│   ├── domain.js                 # Regras de negócio puras
│   ├── memory-repository.js      # Repositório somente para testes
│   └── postgres-repository.js    # Persistência e transações
├── tests/
├── docker-compose.yml            # App + PostgreSQL com volume
├── Dockerfile
└── docs/
    ├── ARQUITETURA.md
    └── GITHUB-E-DEPLOY.md
```

## GitHub e publicação online

O GitHub guarda o código, mas não executa esta API nem o PostgreSQL. Para publicar, conecte o repositório a uma hospedagem Node.js/Docker e a um PostgreSQL gerenciado ou próprio. Veja [docs/GITHUB-E-DEPLOY.md](docs/GITHUB-E-DEPLOY.md).

## Limites atuais

Esta versão já tem banco transacional e login, mas ainda não é um produto completo de produção. Antes de usar com clientes reais, ainda faltam interface web conectada à API, recuperação/troca de senha, edição/desativação de usuários, auditoria detalhada, backups testados, monitoramento, integração com pagamentos/canais de venda, validação de endereço e revisão jurídica/de marca.

Não coloque senhas, chaves ou dados pessoais reais nos arquivos de demonstração nem no repositório.
