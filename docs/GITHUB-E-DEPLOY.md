# Como publicar no GitHub e deixar funcional

## Entenda a diferença

- **GitHub** guarda e versiona o código. Ele não executa esta API Node.js nem hospeda o PostgreSQL da aplicação.
- **GitHub Pages** publica sites estáticos. Ele não roda `server.mjs`, banco de dados ou API.
- Para a API funcionar online, publique o repositório no GitHub e conecte esse repositório a um serviço de hospedagem de aplicações Node.js/Docker, com um PostgreSQL acessível por `DATABASE_URL`.

O painel utilizável criado no Muse é separado deste pacote. Este pacote contém o backend original para você versionar e evoluir. Nenhum deploy é feito apenas por enviar o código ao GitHub.

## 1. Criar o repositório

1. Entre no GitHub e crie um repositório novo, por exemplo `sistema-dark-kitchen`.
2. Comece como **privado** se ainda for testar ou se pretende uso comercial.
3. Não marque a opção de criar README, `.gitignore` ou licença se você for enviar esta pasta já pronta. Isso evita conflito no primeiro envio.
4. Não envie o ZIP do projeto de referência, senhas, chaves, arquivos `.env`, dumps do banco nem dados reais.

## 2. Enviar pelo terminal

Entre na pasta do projeto e execute:

```bash
cd sistema-dark-kitchen
npm ci
npm test
git init
git add .
git commit -m "feat: adiciona PostgreSQL e login ao backend"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/sistema-dark-kitchen.git
git push -u origin main
```

Troque `SEU-USUARIO` pelo seu nome de usuário ou organização no GitHub.

Depois do envio, abra a aba **Actions** do repositório. O fluxo `Testes` instala dependências com `npm ci`, sobe um PostgreSQL de teste e executa `npm test` a cada `push` e `pull request`.

## 3. Rodar localmente com Docker Compose

```bash
cp .env.example .env
# Edite .env: troque POSTGRES_PASSWORD, ADMIN_EMAIL e ADMIN_PASSWORD.
docker compose up --build
curl http://localhost:3333/api/health
```

A resposta esperada inclui `status: "ok"` e `database: "ok"`.

Faça login com o admin definido no `.env` e use o token retornado nas rotas operacionais. O banco fica no volume `postgres_data`; `docker compose down` preserva os dados e `docker compose down -v` apaga o banco local.

## 4. Rodar localmente sem Compose

Você precisa de PostgreSQL acessível e Node.js 20 ou mais recente:

```bash
npm ci
export DATABASE_URL="postgres://usuario:senha@localhost:5432/dark_kitchen"
export ADMIN_EMAIL="admin@example.com"
export ADMIN_PASSWORD="uma-senha-com-12-ou-mais-caracteres"
npm run migrate
npm run seed
npm start
```

O servidor também roda as migrações na inicialização. O seed fictício só entra se as tabelas operacionais estiverem vazias e `SEED_DEMO` não estiver desativado.

## 5. Publicar a API online

### Opção A: plataforma com Docker + PostgreSQL gerenciado

Use o `Dockerfile` incluído e configure:

- `DATABASE_URL` do PostgreSQL gerenciado;
- `DATABASE_SSL=true` se o provedor exigir TLS;
- `NODE_ENV=production`;
- `PORT` fornecida pela plataforma, se houver;
- `ADMIN_EMAIL` e `ADMIN_PASSWORD` fortes apenas para criar o primeiro admin;
- `COOKIE_SECURE=true` atrás de HTTPS;
- `CORS_ORIGINS` somente com os domínios reais do painel, se ele ficar em outra origem;
- `SEED_DEMO=false` quando não quiser dados fictícios em um banco novo de produção;
- `ALLOW_DEMO_RESET=false` em produção;
- verificação de saúde: `GET /api/health`.

Não é necessário disco persistente para `data/state.json`, porque esse arquivo não é mais usado. A persistência fica no PostgreSQL; configure backup e restauração no provedor do banco.

### Opção B: plataforma Node.js sem Docker

Configure:

- versão do Node.js: 20 ou mais recente;
- comando de instalação: `npm ci`;
- comando de início: `npm start`;
- as mesmas variáveis de ambiente da opção A;
- verificação de saúde: `GET /api/health`.

### Opção C: servidor próprio

Instale Node.js 20 ou mais recente e PostgreSQL, clone o repositório, execute `npm ci`, configure as variáveis em um arquivo protegido fora do Git e rode a API atrás de um proxy reverso com HTTPS. Use contêiner ou gerenciador de processos para reiniciar o serviço automaticamente e faça backup do PostgreSQL fora do próprio servidor.

## 6. Antes de abrir ao público

Esta versão já tem PostgreSQL, migrações, login, sessões revogáveis e perfis. Antes de operar com dados reais, ainda revise:

- HTTPS obrigatório e `COOKIE_SECURE=true`;
- senhas fortes e remoção de `ADMIN_PASSWORD` após o bootstrap, se desejado;
- backup automático e restauração testada do PostgreSQL;
- monitoramento, logs e alertas;
- recuperação/troca de senha e gestão completa de usuários;
- auditoria de ações sensíveis;
- limites de requisição adicionais no proxy/plataforma;
- integração segura com pagamentos e canais de venda;
- revisão de licenças, privacidade/LGPD e busca de marca para uso comercial.
