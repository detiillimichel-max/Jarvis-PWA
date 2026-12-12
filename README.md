# Jarvis PWA

Assistente de voz em português para celular, instalável como PWA.

## Recursos
- Conversa com Google Gemini pela API segura da Vercel.
- Fallback automático para Groq e OpenRouter quando Gemini retorna erro temporário (limite/indisponibilidade).
- Pesquisa web sob solicitação explícita: Tavily como primeira opção e Serper como fallback.
- Extração de página via Firecrawl quando o usuário pede para ler/resumir/analisar um link.
- Todas as chaves permanecem exclusivamente no servidor da Vercel.
- Personalidade Jarvis em português brasileiro.
- Memória de conversa local no aparelho, com opção de apagar.
- Catálogo central `apps.json`: registre nome, apelidos e URL de cada PWA; o Jarvis reconhece comandos como “abrir TVOIO”.
- Comandos locais para Google Maps, rotas, buscas de locais, YouTube, Google e WhatsApp.
- Voz configurável e fala com velocidade ajustada.
- Comandos básicos sem IA: hora, data e silêncio.

## Segurança
- A API valida método, formato, tamanho do corpo, quantidade de mensagens e tamanho individual.
- Há um limitador temporário de 20 requisições por minuto por IP e instância da função.
- **Limitação:** o contador em memória é reiniciado quando a função escala ou reinicia. Para proteção forte e compartilhada entre instâncias, configure rate limiting no Vercel Firewall ou use um armazenamento externo com contador atômico.
- Nunca exponha a chave em HTML, JavaScript público, GitHub ou variáveis com prefixos públicos.

## Variáveis Vercel
- `GEMINI_API_KEY`: chave do Google AI Studio, ambiente Production.
- `GROQ_API_KEY`: provedor alternativo de IA.
- `OPENROUTER_API_KEY`: segundo provedor alternativo de IA.
- `TAVILY_API_KEY`: pesquisa web principal.
- `SERPER_API_KEY`: fallback de pesquisa web.
- `FIRECRAWL_API_KEY`: extração de páginas quando solicitada.
- `ELEVENLABS_API_KEY` e `HUGGINGFACE_API_KEY`: cadastradas, mas ainda não são chamadas por esta versão.

Pesquisa externa só é acionada quando a mensagem pede pesquisa na internet/atualidades. Firecrawl só é acionado quando a mensagem contém uma URL e um pedido explícito de leitura, resumo, extração ou análise.

## Privacidade da memória
As conversas são salvas somente no armazenamento local do navegador (`localStorage`) deste aparelho. Não são sincronizadas entre dispositivos. Use **Memória → Apagar toda a memória** para removê-las.

## Deploy
O repositório GitHub está conectado à Vercel. Commits na branch `main` geram novos deployments.
