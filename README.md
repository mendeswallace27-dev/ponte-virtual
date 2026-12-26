# A PONTE

Rede social, lives pela câmera do celular, mercado direto do produtor (sem atravessadores), o espaço de escuta "Desabafe Aqui" e um Painel de Controle para a administração.

Esta versão adiciona:

- **Entrada obrigatória:** Cadastro → Entrar → Acessar. Sem login, só a tela de boas-vindas aparece. Ao atualizar a página, a pessoa continua logada.
- **Verificação:** obrigatória para vendedores (produtos, lojas e lives comerciais) e opcional para usuários comuns. Custa R$ 19,90, vale 40 dias e é paga por Pix ou Mercado Pago (QR Code + Pix Copia e Cola). A administração confirma o pagamento no Controle.
- **Selo do Criador:** a conta oficial do fundador mostra um selo dourado diferenciado e a linha "Criador do A PONTE • Conta Oficial".
- **Privacidade no Perfil:** os dados pessoais ficam ocultos até a pessoa tocar em "Mostrar dados". O Nível de Acesso foi redesenhado e a foto de perfil tem botões separados para "Tirar Foto" (câmera) e "Escolher da Galeria" (só imagens).
- **Moderação sem exclusão:** nenhuma conta é derrubada ou restringida. A foto ou o vídeo que descumprir as regras fica oculto para o público e continua visível para quem postou.
- A aba **Voz** foi removida. A tradução continua dentro do Assistente.

- **Agendamento:** os clientes marcam horários na agenda do criador e veem com clareza o que está livre, ocupado ou já reservado por eles. O criador recebe aviso a cada agendamento ou cancelamento e sincroniza tudo com o Google Agenda, o iPhone ou o Outlook por um link de calendário.
- **Meus Arquivos:** pastas privadas para fotos de perfil, documentos da verificação, imagens de produtos e lojas, gravações de lives e outros arquivos. As lives podem ser gravadas direto para essa pasta.
- **Plano VIP (R$ 29,90 • 30 dias):** o mesmo Assistente, agora com voz profissional feminina ou masculina, na Rede e nas Lives. Inclui 2 GB, links de compartilhamento (temporários ou permanentes) e Lixeira com 30 dias para restaurar arquivos. O Assistente por texto continua gratuito.
- **Suporte:** chamados autenticados dentro do app, com histórico de mensagens para clientes e respostas/encerramento pela administração.

## Tecnologias

- Front-end: um único `public/index.html` (Tailwind via CDN, ícones Lucide) e módulos em `public/js/` para Rede, contas, Agenda/VIP, avisos, conversas e suporte. Não há etapa de build.
- Back-end: Netlify Server em `netlify/server/` (`index.ts` para contas e verificação, `social.ts` para a Rede, o Desabafe e o Assistente, `support.ts` para chamados), com todas as rotas em `/ponte-api/*`.
- Dados: Netlify Database (Postgres) com Drizzle ORM. O schema fica em `db/schema.ts` e as migrações em `netlify/database/migrations/`.
- A Rede guarda perfis, posts, curtidas e seguidores no banco e as fotos no Netlify Blobs. O Desabafe e o Assistente usam o Netlify AI Gateway (modelo `claude-haiku-5-5`, o mais econômico), e cada mensagem consome créditos.
- O cliente do Supabase foi mantido exatamente como estava.

## Rodar localmente

```bash
npm install
npx netlify dev --port 8889
```

Abra http://localhost:8889.

Depois de qualquer mudança no `db/schema.ts`, gere uma migração com `npx drizzle-kit generate --name <descricao>`.

## Configuração

- A conta do criador é reconhecida pelo e-mail `wallacequerozmendes@gmail.com`, que é o padrão. Para usar outro e-mail, defina a variável de ambiente `PONTE_CREATOR_EMAIL`. A primeira conta cadastrada com esse e-mail vira Administrador e recebe o selo de fundador.

## Próximos passos possíveis

- Confirmar o pagamento automaticamente via API do Mercado Pago (hoje um administrador confirma manualmente).
- Enviar um código de confirmação por e-mail na verificação de usuário, usando um serviço de e-mail.
- Levar para o servidor as configurações do Controle (recursos ligados/desligados e permissões), que hoje ficam salvas no aparelho do administrador.
