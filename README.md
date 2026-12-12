# Jarvis PWA

Assistente de voz em português para celular, instalável como PWA.

- Toque para falar (reconhecimento de voz pt-BR no Chrome Android) e respostas faladas.
- Conversa com o Google Gemini por uma Vercel Function. A chave fica no servidor, na variável secreta `GEMINI_API_KEY`; nunca é enviada ao navegador nem armazenada no repositório.
- Comandos sem chave: horas, data, abrir Cinema do Drive, YouTube, Google e WhatsApp, e calar.
- Só escuta com o app aberto. Não escuta em segundo plano.
- Sem rastreamento.

## Configuração na Vercel

1. Abra o projeto **Jarvis-PWA** na Vercel.
2. Entre em **Settings → Environment Variables**.
3. Crie `GEMINI_API_KEY`, tipo **Secret**, nos ambientes Production, Preview e Development conforme necessário.
4. Salve e faça um novo deployment para aplicar a variável.
5. Abra o app e use **Conexão → Testar conexão**.

A chave é lida somente por `api/gemini.js` com `process.env.GEMINI_API_KEY`. Não use prefixos públicos como `VITE_` ou `NEXT_PUBLIC_`.

## Como usar

1. Abra o endereço do app no Chrome do celular e instale o PWA.
2. Toque em **Falar com o Jarvis** ou escreva sua pergunta.
3. A primeira resposta de IA depende da configuração da variável secreta acima.
