# Como publicar no GitHub e deixar funcional

## Entenda a diferença

- **GitHub** guarda e versiona o código. Ele não executa esta API Node.js.
- **GitHub Pages** publica sites estáticos. Ele não roda `server.mjs`, banco de dados ou API.
- Para a API funcionar online, publique o repositório no GitHub e conecte esse repositório a um serviço de hospedagem de aplicações, como um servidor próprio ou uma plataforma que aceite Node.js/Docker.

O painel utilizável criado no Muse é separado deste pacote. Este ZIP contém a base de código/API original para você versionar e evoluir.

## 1. Criar o repositório

1. Entre no GitHub e crie um repositório novo, por exemplo `sistema-dark-kitchen`.
2. Comece como **privado** se ainda for testar ou se pretende uso comercial.
3. Não marque a opção de criar README, `.gitignore` ou licença se você for enviar esta pasta já pronta. Isso evita conflito no primeiro envio.
4. Não envie o ZIP do projeto de referência, senhas, chaves, arquivos `.env` nem `data/state.json`.

## 2. Enviar pelo terminal

Descompacte o ZIP, entre na pasta e execute:

```bash
cd sistema-dark-kitchen
npm test
git init
git add .
git commit -m "feat: cria base original de dark kitchen"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/sistema-dark-kitchen.git
git push -u origin main
```

Troque `SEU-USUARIO` pelo seu nome de usuário ou organização no GitHub.

Depois do envio, abra a aba **Actions** do repositório. O fluxo `Testes` deve executar `npm test` automaticamente a cada `push` e `pull request`.

## 3. Rodar localmente

```bash
npm start
curl http://localhost:3333/api/health
```

A resposta esperada é um JSON com `status: "ok"`.

## 4. Publicar a API online

### Opção A: plataforma com Docker

Use o `Dockerfile` incluído. Configure:

- porta exposta pela plataforma na variável `PORT`, se ela fornecer uma;
- comando de início: `node server.mjs`;
- verificação de saúde: `GET /api/health`;
- disco persistente montado em `/app/data`, se a plataforma oferecer.

Sem disco persistente, o arquivo `data/state.json` pode ser apagado quando o serviço reiniciar ou for republicado. Para produção, substitua esse arquivo por um banco de dados.

### Opção B: plataforma Node.js sem Docker

Configure:

- versão do Node.js: 20 ou mais recente;
- comando de instalação: nenhum é necessário, pois não há dependências externas;
- comando de início: `npm start`;
- variável `PORT` fornecida pela plataforma;
- verificação de saúde: `GET /api/health`.

### Opção C: servidor próprio

Instale Node.js 20 ou mais recente, clone o repositório, execute os testes e rode `npm start` atrás de um proxy reverso com HTTPS. Use um gerenciador de processos ou contêiner para reiniciar o serviço automaticamente.

## 5. Antes de abrir ao público

Esta base ainda não tem autenticação, permissões, banco transacional, backups nem proteção contra abuso. Não exponha a API publicamente com dados reais antes de adicionar:

- login e controle de acesso;
- banco de dados e migrações;
- validação e limite de requisições;
- HTTPS;
- registros de auditoria;
- backups e monitoramento;
- revisão de licenças e busca de marca para uso comercial.
